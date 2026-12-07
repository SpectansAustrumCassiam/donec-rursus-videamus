import {
  ASSET_CACHE_NAME,
  canonicalAssetUrl,
  deleteCachedChunks,
  getGameAssetManifest,
  inspectCacheStatus,
  isCacheWriteLimited,
  listCachedChunkKeys,
  resetCacheWriteLimit,
} from './asset-cache.js';
import { fetchAsset } from './art/source-gltf.js';
import {
  downloadAndVerifyChunk,
  fetchChunkManifest,
  reassembleChunkedAsset,
} from './chunked-download.js';
import { recordTiming } from './perf-timing.js';

const DOWNLOAD_CONCURRENCY = 6;
const SESSION_INTENT_KEY = 'drv-preload-intent-v1';
const MAX_AUTO_RESUMES = 4;
const UNAVAILABLE_CHUNK_STATUSES = new Set([403, 404, 410]);

function readSessionIntent() {
  try {
    return globalThis.sessionStorage?.getItem(SESSION_INTENT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSessionIntent(active) {
  try {
    if (!globalThis.sessionStorage) return;
    if (active) globalThis.sessionStorage.setItem(SESSION_INTENT_KEY, '1');
    else globalThis.sessionStorage.removeItem(SESSION_INTENT_KEY);
  } catch {}
}

export async function runDownloadGate({
  onReady,
  onWarmStart = null,
  priorityPaths = [],
  concurrency = DOWNLOAD_CONCURRENCY,
  manifest = getGameAssetManifest(),
  fetcher = fetchAsset,
  useChunkedDownload = Boolean(typeof import.meta !== 'undefined' && import.meta.env?.PROD),
  chunkBase = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './',
  chunkManifestOverride = null,
} = {}) {
  const gate = document.getElementById('download-gate');
  const startButton = document.getElementById('download-start');
  const retryButton = document.getElementById('download-retry');
  const progressWrap = document.getElementById('download-progress-wrap');
  const progressBar = document.getElementById('download-progress-bar');
  const progressPercent = document.getElementById('download-progress-percent');
  const statusLine = document.getElementById('download-status');
  const detailLine = document.getElementById('download-detail');
  const noteLine = document.getElementById('download-note');

  // Offline single-file build (file://) does not perform network pre-download.
  if (!gate || globalThis.location?.protocol === 'file:') {
    if (gate) gate.hidden = true;
    writeSessionIntent(false);
    onReady();
    return { skipped: true, cacheName: ASSET_CACHE_NAME };
  }

  const initialStatus = await inspectCacheStatus(manifest);

  // Resume / same-version cache hit: skip re-downloading and enter immediately.
  if (initialStatus.complete) {
    gate.hidden = true;
    writeSessionIntent(false);
    onReady();
    return { skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME };
  }

  gate.hidden = false;

  const prioritySet = new Set(priorityPaths);
  const hasLargeAssets = manifest.some((item) => item.bytes >= 4 * 1024 * 1024);
  const canUseChunks = Boolean(
    useChunkedDownload &&
    fetcher === fetchAsset &&
    initialStatus.readAvailable &&
    (chunkManifestOverride || hasLargeAssets),
  );

  // 本地磁盘读分块目录 (<2ms)，绝不阻塞按钮显示与事件绑定；网络拉取 chunk-manifest.json 并发进行
  const cachedChunkKeys = canUseChunks ? await listCachedChunkKeys() : new Set();
  let chunkManifest = chunkManifestOverride ?? null;
  const chunkManifestPromise = canUseChunks && !chunkManifest
    ? fetchChunkManifest(chunkBase).then((m) => { chunkManifest = m; syncManifestTotals(); renderProgress(); return m; })
    : Promise.resolve(chunkManifest);

  const state = {
    running: false,
    cachedSet: new Set(initialStatus.cachedSet),
    cachedChunkKeys,
    failed: [],
    itemLoaded: new Map(),
    itemTotal: new Map(),
    chunkLoaded: new Map(),
    storageLimited: !initialStatus.readAvailable || initialStatus.writeLimited,
    autoResumeCount: 0,
  };

  const priorityUrls = manifest.filter((item) => prioritySet.has(item.path)).map((item) => item.url);
  let warmStartTriggered = false;
  function maybeTriggerWarmStart() {
    if (warmStartTriggered || !onWarmStart || priorityUrls.length === 0) return;
    if (priorityUrls.every((url) => state.cachedSet.has(url))) {
      warmStartTriggered = true;
      try { onWarmStart(); } catch (error) { console.warn('首幕并行预热失败（已忽略，放行后继续）', error); }
    }
  }

  // Some clients cannot retrieve a particular chunk URL even though the original
  // asset is reachable. Remember only that file's fallback for this gate session.
  const wholeFileFallbacks = new Set();
  function getChunkEntry(item) {
    if (wholeFileFallbacks.has(item.url)) return null;
    return chunkManifest?.files?.[item.path] ?? null;
  }

  // 计算每个内容寻址块当前被多少个「尚未缓存的清单文件」引用，防止共享块提前被删
  function buildRemainingChunkRefs(targetList) {
    const refs = new Map();
    if (!chunkManifest) return refs;
    for (const item of targetList) {
      if (state.cachedSet.has(item.url)) continue;
      const entry = getChunkEntry(item);
      if (!entry) continue;
      const uniqueKeys = new Set(entry.chunks.map((c) => c.key));
      for (const k of uniqueKeys) {
        refs.set(k, (refs.get(k) || 0) + 1);
      }
    }
    return refs;
  }

  function syncManifestTotals() {
    for (const item of manifest) {
      const done = state.cachedSet.has(item.url);
      const chunkEntry = getChunkEntry(item);
      if (chunkEntry) {
        const totalWire = chunkEntry.chunks.reduce((s, c) => s + c.wireBytes, 0);
        state.itemTotal.set(item.url, totalWire);
        let verifiedWire = 0;
        for (const c of chunkEntry.chunks) {
          const cDone = done || state.cachedChunkKeys.has(c.key);
          const bytes = cDone ? c.wireBytes : (state.running ? (state.chunkLoaded.get(c.key) || 0) : 0);
          state.chunkLoaded.set(c.key, bytes);
          verifiedWire += bytes;
        }
        state.itemLoaded.set(item.url, done ? totalWire : verifiedWire);
      } else {
        state.itemTotal.set(item.url, item.bytes);
        if (done) state.itemLoaded.set(item.url, item.bytes);
        else if (!state.running) state.itemLoaded.set(item.url, 0);
      }
    }
  }

  syncManifestTotals();
  maybeTriggerWarmStart();

  function computeTotals() {
    let loaded = 0;
    let total = 0;
    for (const item of manifest) {
      const chunkEntry = getChunkEntry(item);
      if (chunkEntry && !state.cachedSet.has(item.url)) {
        let itemSum = 0;
        let itemTot = 0;
        for (const c of chunkEntry.chunks) {
          itemTot += c.wireBytes;
          itemSum += state.chunkLoaded.get(c.key) || 0;
        }
        total += itemTot;
        loaded += itemSum;
      } else {
        const itemTot = Math.max(state.itemTotal.get(item.url) || item.bytes, state.itemLoaded.get(item.url) || 0);
        total += itemTot;
        loaded += state.itemLoaded.get(item.url) || 0;
      }
    }
    const allCached = manifest.every(({ url }) => state.cachedSet.has(url));
    const percent = total > 0 ? Math.min(allCached ? 100 : 99, Math.round((loaded / total) * 100)) : 0;
    return { loaded, total, percent, doneCount: state.cachedSet.size, totalCount: manifest.length };
  }

  // 无剧透进度显示：正常等待文字严格只显示「加载中…」，百分比独立显示在进度条旁
  let lastRenderedKey = '';
  function renderProgress(errorMessage = null, detailOverride = null) {
    const { percent } = computeTotals();
    const statusText = errorMessage ? errorMessage : (state.running ? '加载中…' : '');
    const detailText = errorMessage ? (detailOverride ?? '') : '';
    const renderKey = `${percent}|${statusText}|${detailText}`;
    if (renderKey === lastRenderedKey) return;
    lastRenderedKey = renderKey;
    if (progressBar) {
      progressBar.style.width = `${percent}%`;
      progressBar.setAttribute('aria-valuenow', String(percent));
    }
    if (progressPercent) {
      progressPercent.textContent = `${percent}%`;
    }
    statusLine.textContent = statusText;
    detailLine.textContent = detailText;
  }

  if (initialStatus.cachedCount > 0 || state.cachedChunkKeys.size > 0) {
    progressWrap.hidden = false;
  }

  function showUnsupportedCacheNotice() {
    startButton.hidden = true;
    retryButton.textContent = '重新检测缓存';
    retryButton.hidden = false;
    if (noteLine) {
      noteLine.hidden = false;
      noteLine.textContent = '请改用系统浏览器（如 Safari / Chrome）打开本页面。';
    }
    renderProgress('当前浏览器不支持离线资源缓存，无法进入游戏。', '请改用系统浏览器打开后重新下载。');
  }

  // 初始即不支持 Cache Storage 时：严格拒绝按幕网络回退，引导改用系统浏览器
  if (!initialStatus.readAvailable) {
    writeSessionIntent(false);
    showUnsupportedCacheNotice();
  } else {
    renderProgress();
  }

  async function refreshPersistentStateFromDisk() {
    const freshStatus = await inspectCacheStatus(manifest);
    // 严格以磁盘真实缓存替换内存集合，绝不用旧 cachedSet 合并掩盖已被系统清理的资源
    state.cachedSet = new Set(freshStatus.cachedSet);
    if (canUseChunks && freshStatus.readAvailable) {
      const freshChunks = await listCachedChunkKeys();
      state.cachedChunkKeys = new Set(freshChunks);
    } else {
      state.cachedChunkKeys = new Set();
    }
    syncManifestTotals();
    return freshStatus;
  }

  async function executeItems(targetItems, { isRetry = false, workerConcurrency = concurrency } = {}) {
    await chunkManifestPromise;
    syncManifestTotals();

    const orderedItems = targetItems
      .filter((item) => !state.cachedSet.has(item.url))
      .sort((a, b) => {
        const ap = prioritySet.has(a.path) ? 1 : 0;
        const bp = prioritySet.has(b.path) ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return (b.bytes || 0) - (a.bytes || 0);
      });

    const chunkRefCount = buildRemainingChunkRefs(manifest);
    const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
    const tasks = [];
    const inFlightChunks = new Map();
    let completedNetworkChunks = 0;

    for (const item of orderedItems) {
      const chunkEntry = getChunkEntry(item);
      if (chunkEntry) {
        const tracker = {
          item,
          chunkEntry,
          remaining: chunkEntry.chunks.length,
          failed: false,
          reassembling: false,
        };
        for (const chunk of chunkEntry.chunks) {
          if (state.cachedChunkKeys.has(chunk.key)) {
            tracker.remaining--;
          } else {
            tasks.push({ kind: 'chunk', item, chunk, chunkEntry, tracker });
          }
        }
        if (tracker.remaining === 0) {
          tasks.push({ kind: 'reassemble', item, chunkEntry, tracker });
        }
      } else {
        tasks.push({ kind: 'file', item });
      }
    }

    let cursor = 0;
    let stopForQuota = false;
    const failedItems = [];

    async function ensureChunkDownloaded(chunk, chunkUrl, onProgress) {
      if (state.cachedChunkKeys.has(chunk.key)) {
        return { reused: true, quotaExceeded: false };
      }
      if (inFlightChunks.has(chunk.key)) {
        return await inFlightChunks.get(chunk.key);
      }
      const p = downloadAndVerifyChunk(chunk, chunkUrl, {
        refresh: isRetry, onProgress, readPeerProgress: () => completedNetworkChunks,
      }).then((result) => {
        if (!result.reused && !result.quotaExceeded) completedNetworkChunks++;
        return result;
      })
        .finally(() => { inFlightChunks.delete(chunk.key); });
      inFlightChunks.set(chunk.key, p);
      return await p;
    }

    const chunkRepairs = new Map();

    function repairChunk(chunk) {
      if (chunkRepairs.has(chunk.key)) return chunkRepairs.get(chunk.key);
      state.cachedChunkKeys.delete(chunk.key);
      state.chunkLoaded.set(chunk.key, 0);
      const url = canonicalAssetUrl(new URL(chunkBase + chunk.path, originBase).href);
      const repair = ensureChunkDownloaded(chunk, url, (received) => {
        state.chunkLoaded.set(chunk.key, Math.min(received, chunk.wireBytes));
        renderProgress();
      }).then((result) => {
        if (!result.quotaExceeded && !isCacheWriteLimited()) {
          state.cachedChunkKeys.add(chunk.key);
          state.chunkLoaded.set(chunk.key, chunk.wireBytes);
        }
        return result;
      });
      // Retain one repair result (not the bytes) per key for all referring files.
      chunkRepairs.set(chunk.key, repair);
      return repair;
    }

    async function tryReassemble(tracker) {
      if (tracker.reassembling || tracker.failed || tracker.remaining > 0 || stopForQuota) return;
      tracker.reassembling = true;
      const repairedKeys = new Set();
      const uniqueKeys = new Set(tracker.chunkEntry.chunks.map((c) => c.key));
      const reportFailure = (error) => {
        tracker.failed = true;
        failedItems.push({ item: tracker.item, error });
      };
      const reportQuota = () => {
        stopForQuota = true;
        state.storageLimited = true;
        reportFailure(new Error('本地存储空间不足'));
      };
      try {
        while (!stopForQuota) {
          try {
            const keepChunkKeys = new Set();
            for (const k of uniqueKeys) {
              if ((chunkRefCount.get(k) || 0) > 1) keepChunkKeys.add(k);
            }
            const res = await reassembleChunkedAsset(tracker.chunkEntry, tracker.item.url, { keepChunkKeys });
            if (res.quotaExceeded || isCacheWriteLimited()) {
              reportQuota();
              return;
            }
            for (const k of uniqueKeys) {
              const nextRef = Math.max(0, (chunkRefCount.get(k) || 1) - 1);
              chunkRefCount.set(k, nextRef);
            }
            for (const deletedKey of res.deletedChunkKeys) {
              state.cachedChunkKeys.delete(deletedKey);
            }
            const totalWire = state.itemTotal.get(tracker.item.url) || tracker.item.bytes;
            state.itemLoaded.set(tracker.item.url, totalWire);
            state.cachedSet.add(tracker.item.url);
            maybeTriggerWarmStart();
            return;
          } catch (error) {
            console.warn('分块重组失败', tracker.item.path, error);
            const badKey = error?.corruptChunkKey;
            const badChunk = badKey && tracker.chunkEntry.chunks.find((c) => c.key === badKey);
            if (!badChunk || repairedKeys.has(badKey) || stopForQuota) {
              if (badKey) {
                state.cachedChunkKeys.delete(badKey);
                state.chunkLoaded.set(badKey, 0);
              }
              reportFailure(error);
              return;
            }
            repairedKeys.add(badKey);
            try {
              const result = await repairChunk(badChunk);
              if (result.quotaExceeded || isCacheWriteLimited()) {
                reportQuota();
                return;
              }
            } catch (repairError) {
              console.warn('损坏分块重拉失败', tracker.item.path, badKey, repairError);
              reportFailure(repairError);
              return;
            }
          }
        }
      } finally {
        renderProgress();
      }
    }

    // Keep network workers fetching while completed files are checked and
    // assembled. Serialize the disk-heavy work and bound the number of files
    // waiting on it so slower devices do not accumulate temporary cache data.
    const queuedAssemblies = new Set();
    let assemblyTail = Promise.resolve();
    const maxPendingAssemblies = 2;

    async function enqueueAssembly(tracker) {
      while (queuedAssemblies.size >= maxPendingAssemblies && !stopForQuota) {
        await Promise.race(queuedAssemblies);
      }
      if (stopForQuota) return;
      const job = assemblyTail.then(() => {
        if (!stopForQuota) return tryReassemble(tracker);
      }).catch((error) => {
        tracker.failed = true;
        failedItems.push({ item: tracker.item, error });
      }).finally(() => queuedAssemblies.delete(job));
      queuedAssemblies.add(job);
      assemblyTail = job;
    }

    async function worker() {
      while (cursor < tasks.length && !stopForQuota) {
        const task = tasks[cursor++];
        if (task.kind === 'reassemble') {
          await enqueueAssembly(task.tracker);
          continue;
        }
        if (task.kind === 'chunk') {
          const { chunk, tracker } = task;
          if (tracker.failed) continue;
          const chunkUrl = canonicalAssetUrl(new URL(chunkBase + chunk.path, originBase).href);
          try {
            const res = await ensureChunkDownloaded(chunk, chunkUrl, (received) => {
              state.chunkLoaded.set(chunk.key, Math.min(received, chunk.wireBytes));
              renderProgress();
            });
            if (res.quotaExceeded || isCacheWriteLimited()) {
              stopForQuota = true;
              state.storageLimited = true;
              state.chunkLoaded.set(chunk.key, 0);
              if (!tracker.failed) {
                tracker.failed = true;
                failedItems.push({ item: tracker.item, error: new Error('本地存储空间不足') });
              }
              break;
            }
            state.cachedChunkKeys.add(chunk.key);
            state.chunkLoaded.set(chunk.key, chunk.wireBytes);
            tracker.remaining = Math.max(0, tracker.remaining - 1);
            renderProgress();
            if (tracker.remaining === 0) {
              await enqueueAssembly(tracker);
            }
          } catch (error) {
            console.warn('分块下载失败', tracker.item.path, chunk.key, error);
            state.chunkLoaded.set(chunk.key, 0);
            if (!tracker.failed) {
              tracker.failed = true;
              if (UNAVAILABLE_CHUNK_STATUSES.has(error?.status)) {
                wholeFileFallbacks.add(tracker.item.url);
                state.itemTotal.set(tracker.item.url, tracker.item.bytes);
                tasks.push({ kind: 'file', item: tracker.item, forceFresh: true });
              } else {
                failedItems.push({ item: tracker.item, error });
              }
            }
            renderProgress();
          }
          continue;
        }

        const { item, forceFresh = false } = task;
        state.itemLoaded.set(item.url, 0);
        renderProgress();
        try {
          await fetcher(item.url, item.label, {
            refresh: isRetry || forceFresh,
            asBlob: false,
            storeInCache: true,
            discardBody: true,
            expectedBytes: item.bytes,
            onProgress(received, contentLength) {
              if (contentLength > 0) state.itemTotal.set(item.url, Math.max(item.bytes, contentLength));
              state.itemLoaded.set(item.url, received);
              renderProgress();
            },
          });
          if (isCacheWriteLimited()) {
            stopForQuota = true;
            state.storageLimited = true;
            state.itemLoaded.set(item.url, 0);
            failedItems.push({ item, error: new Error('本地存储空间不足') });
            break;
          }
          const finalTotal = Math.max(state.itemTotal.get(item.url) || item.bytes, state.itemLoaded.get(item.url) || item.bytes);
          state.itemTotal.set(item.url, finalTotal);
          state.itemLoaded.set(item.url, finalTotal);
          state.cachedSet.add(item.url);
          maybeTriggerWarmStart();
        } catch (error) {
          console.warn('资源下载失败', item.path, error);
          state.itemLoaded.set(item.url, 0);
          failedItems.push({ item, error });
        } finally {
          renderProgress();
        }
      }
    }

    const workerCount = Math.max(1, Math.min(workerConcurrency, tasks.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    await assemblyTail;
    // Free redundant pieces only after the complete original is cached and
    // all chunk workers have settled; keep any pieces another file still needs.
    const usedElsewhere = buildRemainingChunkRefs(manifest);
    const disposable = new Set();
    for (const item of orderedItems) {
      if (!wholeFileFallbacks.has(item.url) || !state.cachedSet.has(item.url)) continue;
      for (const { key } of chunkManifest?.files?.[item.path]?.chunks ?? []) {
        if (!usedElsewhere.has(key) && state.cachedChunkKeys.has(key)) disposable.add(key);
      }
    }
    if (disposable.size > 0) {
      await deleteCachedChunks([...disposable]);
      for (const key of disposable) state.cachedChunkKeys.delete(key);
    }
    return { stopForQuota, failedItems, requested: orderedItems.length };
  }

  return new Promise((resolve) => {
    let finished = false;
    let batchActive = false;
    let resumeRequested = false;
    let detachLifecycle = () => {};

    function enterGame(meta) {
      if (finished) return;
      finished = true;
      detachLifecycle();
      writeSessionIntent(false);
      gate.hidden = true;
      onReady();
      resolve(meta);
    }

    async function runBatch(isRetry, { fromAutoResume = false } = {}) {
      if (batchActive || finished) return;
      batchActive = true;
      try {
        await executeBatch(isRetry, { fromAutoResume });
      } catch (error) {
        console.warn('预下载未完成', error);
        state.running = false;
        retryButton.textContent = '重试下载';
        retryButton.hidden = false;
        renderProgress('下载失败，请检查网络后重试。', '');
      } finally {
        batchActive = false;
        if (resumeRequested) {
          resumeRequested = false;
          maybeAutoResume('afterBatch');
        }
      }
    }

    async function executeBatch(isRetry, { fromAutoResume }) {
      if (isRetry) {
        resetCacheWriteLimit();
      }

      // 每次开始/重试均重新核对磁盘真实持久缓存，绝不沿用可能过期的内存 cachedSet
      const freshStatus = await refreshPersistentStateFromDisk();
      if (!freshStatus.readAvailable) {
        writeSessionIntent(false);
        showUnsupportedCacheNotice();
        return;
      }
      if (freshStatus.complete) {
        enterGame({ skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME, count: manifest.length });
        return;
      }

      const batchStart = performance.now();
      state.running = true;
      state.failed = [];
      state.storageLimited = false;
      startButton.hidden = true;
      retryButton.hidden = true;
      retryButton.textContent = '重试失败项';
      if (noteLine) noteLine.hidden = true;
      progressWrap.hidden = false;
      renderProgress();

      let stopForQuota = false;
      let failedItems = [];
      let requested = 0;

      // 最多执行 1 轮常规下载 + 1 轮最终持久化复核补漏（防止下载中途系统清理缓存导致漏项放行）
      for (let pass = 0; pass < 2; pass++) {
        const res = await executeItems(manifest, {
          isRetry: isRetry || pass > 0,
          workerConcurrency: concurrency,
        });
        stopForQuota = res.stopForQuota;
        failedItems = res.failedItems;
        requested += res.requested;
        if (stopForQuota || isCacheWriteLimited() || failedItems.length > 0) break;

        // 放行前强制重新核对持久缓存，确认 55 项全部真实落盘
        const verified = await refreshPersistentStateFromDisk();
        if (!verified.readAvailable) {
          state.running = false;
          writeSessionIntent(false);
          showUnsupportedCacheNotice();
          return;
        }
        if (verified.complete) {
          state.running = false;
          recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
            requested,
            cached: verified.cachedCount,
            failed: 0,
            usedChunkedDownload: Boolean(chunkManifest),
            fromAutoResume,
          });
          enterGame({
            skipped: false,
            reusedCache: false,
            cacheName: ASSET_CACHE_NAME,
            count: manifest.length,
            usedChunkedDownload: Boolean(chunkManifest),
          });
          return;
        }
        console.warn(`持久缓存最终核对发现缺失项 (${verified.cachedCount}/${manifest.length})，自动补齐`);
      }

      state.failed = failedItems;
      state.running = false;
      recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
        requested,
        cached: state.cachedSet.size,
        failed: state.failed.length,
        usedChunkedDownload: Boolean(chunkManifest),
        fromAutoResume,
      });

      if (stopForQuota || isCacheWriteLimited()) {
        if (noteLine) {
          noteLine.hidden = false;
          noteLine.textContent = '已下载的资源已保留，无需重新下载。';
        }
        retryButton.textContent = '重试下载';
        retryButton.hidden = false;
        renderProgress('本地存储空间不足，已暂停预下载。', '请清理存储空间或改用系统浏览器后重试。');
        return;
      }

      if (state.failed.length > 0) {
        console.warn('本次下载失败项:', state.failed.map((f) => f.item.path));
        retryButton.textContent = '重试失败项';
        retryButton.hidden = false;
        renderProgress('下载失败，请检查网络后重试。', '');
        return;
      }

      // 经过补漏仍未全量落盘（例如浏览器持续驱逐缓存）时严格拒绝放行
      retryButton.textContent = '重试下载';
      retryButton.hidden = false;
      if (noteLine) {
        noteLine.hidden = false;
        noteLine.textContent = '如反复提示空间或缓存异常，请改用系统浏览器打开。';
      }
      renderProgress('部分资源未完成缓存，请重试。', '');
    }

    function maybeAutoResume(source) {
      if (finished || state.storageLimited || isCacheWriteLimited()) return;
      if (!readSessionIntent() || state.autoResumeCount >= MAX_AUTO_RESUMES) return;
      if (globalThis.document?.hidden && source === 'visibilitychange') return;
      // The lock also covers async cache verification, before state.running is set.
      // Coalesce lifecycle wakes and spend retry budget only once a new batch can start.
      if (batchActive) {
        resumeRequested = true;
        return;
      }
      state.autoResumeCount++;
      void runBatch(true, { fromAutoResume: true });
    }

    const onVisibility = () => { if (!globalThis.document?.hidden) maybeAutoResume('visibilitychange'); };
    const onPageShow = () => maybeAutoResume('pageshow');
    const onResume = () => maybeAutoResume('resume');
    const onOnline = () => maybeAutoResume('online');

    globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
    globalThis.document?.addEventListener?.('resume', onResume);
    globalThis.window?.addEventListener?.('pageshow', onPageShow);
    globalThis.window?.addEventListener?.('online', onOnline);
    detachLifecycle = () => {
      globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
      globalThis.document?.removeEventListener?.('resume', onResume);
      globalThis.window?.removeEventListener?.('pageshow', onPageShow);
      globalThis.window?.removeEventListener?.('online', onOnline);
    };

    startButton.addEventListener('click', () => {
      writeSessionIntent(true);
      state.autoResumeCount = 0;
      void runBatch(false);
    });
    retryButton.addEventListener('click', () => {
      writeSessionIntent(true);
      state.autoResumeCount = 0;
      void runBatch(true);
    });

    // 同标签重载/从冻结恢复时：若会话记录了玩家已点过下载，则自动接着已有缓存/分片续传，无需再点
    if (initialStatus.readAvailable && readSessionIntent() && globalThis.navigator?.onLine !== false) {
      void runBatch(false, { fromAutoResume: true });
    }
  });
}
