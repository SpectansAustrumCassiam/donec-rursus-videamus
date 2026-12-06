import {
  ASSET_CACHE_NAME,
  canonicalAssetUrl,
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

export async function runDownloadGate({
  onReady,
  onWarmStart = null,
  onBackgroundReady = null,
  priorityPaths = [],
  fastStart = false,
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
  const continueButton = document.getElementById('download-continue');
  const progressWrap = document.getElementById('download-progress-wrap');
  const progressBar = document.getElementById('download-progress-bar');
  const progressPercent = document.getElementById('download-progress-percent');
  const statusLine = document.getElementById('download-status');
  const detailLine = document.getElementById('download-detail');
  const noteLine = document.getElementById('download-note');

  // Offline single-file build (file://) does not perform network pre-download.
  if (!gate || globalThis.location?.protocol === 'file:') {
    if (gate) gate.hidden = true;
    onReady();
    return { skipped: true, cacheName: ASSET_CACHE_NAME };
  }

  const initialStatus = await inspectCacheStatus(manifest);

  // Resume / same-version cache hit: skip re-downloading and enter immediately.
  if (initialStatus.complete) {
    gate.hidden = true;
    onReady();
    return { skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME };
  }

  gate.hidden = false;

  const prioritySet = new Set(priorityPaths);
  const fastStartActive = Boolean(fastStart && prioritySet.size > 0);
  const gateManifest = fastStartActive
    ? manifest.filter((item) => prioritySet.has(item.path))
    : manifest;
  const backgroundItems = fastStartActive
    ? manifest.filter((item) => !prioritySet.has(item.path))
    : [];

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
  let chunkManifestPromise = canUseChunks && !chunkManifest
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

  function getChunkEntry(item) {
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
          const prev = state.chunkLoaded.get(c.key) || 0;
          const bytes = cDone ? c.wireBytes : prev;
          state.chunkLoaded.set(c.key, bytes);
          verifiedWire += bytes;
        }
        state.itemLoaded.set(item.url, done ? totalWire : verifiedWire);
      } else {
        state.itemTotal.set(item.url, item.bytes);
        if (done) state.itemLoaded.set(item.url, item.bytes);
        else if (!state.itemLoaded.has(item.url)) state.itemLoaded.set(item.url, 0);
      }
    }
  }

  syncManifestTotals();
  maybeTriggerWarmStart();

  function computeTotals() {
    let loaded = 0;
    let total = 0;
    for (const item of gateManifest) {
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
    const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    return { loaded, total, percent, doneCount: state.cachedSet.size, totalCount: gateManifest.length };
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

  // 初始即不支持 Cache Storage 时：不把资源塞进 JS 内存，直接给出可恢复选项
  if (!initialStatus.readAvailable) {
    startButton.hidden = true;
    if (continueButton) continueButton.hidden = false;
    if (retryButton) {
      retryButton.textContent = '重新检测缓存';
      retryButton.hidden = false;
    }
    if (noteLine) {
      noteLine.hidden = false;
      noteLine.textContent = '当前环境不支持本地离线缓存，可按场景加载继续游玩。';
    }
    renderProgress('当前环境不支持本地离线缓存。', '');
  } else {
    renderProgress();
  }

  // 通用的分块+单文件批量下载引擎（供开局门户与可选 fastStart 后台预加载复用）
  async function executeItems(targetItems, { isRetry = false, workerConcurrency = concurrency, background = false } = {}) {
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

    // 共享块引用计数涵盖全部未缓存清单项（确保在后台或后续文件用到同块前绝不删除）
    const chunkRefCount = buildRemainingChunkRefs(manifest);
    const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
    const tasks = [];
    const inFlightChunks = new Map();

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
      const p = downloadAndVerifyChunk(chunk, chunkUrl, { refresh: isRetry, onProgress })
        .finally(() => { inFlightChunks.delete(chunk.key); });
      inFlightChunks.set(chunk.key, p);
      return await p;
    }

    async function tryReassemble(tracker, recoveredCorrupt = false) {
      if (tracker.reassembling || tracker.failed || tracker.remaining > 0 || stopForQuota) return;
      tracker.reassembling = true;
      try {
        // 计算重组后仍被其他未缓存文件引用的共享块集合，重组期间严禁删除这些块
        const uniqueKeys = new Set(tracker.chunkEntry.chunks.map((c) => c.key));
        const keepChunkKeys = new Set();
        for (const k of uniqueKeys) {
          if ((chunkRefCount.get(k) || 0) > 1) keepChunkKeys.add(k);
        }
        const res = await reassembleChunkedAsset(tracker.chunkEntry, tracker.item.url, { keepChunkKeys });
        if (res.quotaExceeded || isCacheWriteLimited()) {
          stopForQuota = true;
          state.storageLimited = true;
          failedItems.push({ item: tracker.item, error: new Error('本地存储空间不足') });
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
      } catch (error) {
        console.warn('分块重组失败', tracker.item.path, error);
        if (error?.corruptChunkKey && !recoveredCorrupt) {
          const badKey = error.corruptChunkKey;
          state.cachedChunkKeys.delete(badKey);
          state.chunkLoaded.set(badKey, 0);
          const badChunk = tracker.chunkEntry.chunks.find((c) => c.key === badKey);
          if (badChunk) {
            const badUrl = canonicalAssetUrl(new URL(chunkBase + badChunk.path, originBase).href);
            try {
              const redown = await ensureChunkDownloaded(badChunk, badUrl, (received) => {
                state.chunkLoaded.set(badChunk.key, Math.min(received, badChunk.wireBytes));
                if (!background) renderProgress();
              });
              if (!redown.quotaExceeded && !isCacheWriteLimited()) {
                state.cachedChunkKeys.add(badChunk.key);
                state.chunkLoaded.set(badChunk.key, badChunk.wireBytes);
                tracker.reassembling = false;
                await tryReassemble(tracker, true);
                return;
              }
            } catch (redownErr) {
              console.warn('损坏分块重拉失败', tracker.item.path, badKey, redownErr);
            }
          }
        }
        tracker.failed = true;
        failedItems.push({ item: tracker.item, error });
      } finally {
        if (!background) renderProgress();
      }
    }

    async function worker() {
      while (cursor < tasks.length && !stopForQuota) {
        const task = tasks[cursor++];
        if (task.kind === 'reassemble') {
          await tryReassemble(task.tracker);
          continue;
        }
        if (task.kind === 'chunk') {
          const { chunk, tracker } = task;
          if (tracker.failed) continue;
          const chunkUrl = canonicalAssetUrl(new URL(chunkBase + chunk.path, originBase).href);
          try {
            const res = await ensureChunkDownloaded(chunk, chunkUrl, (received) => {
              state.chunkLoaded.set(chunk.key, Math.min(received, chunk.wireBytes));
              if (!background) renderProgress();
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
            if (!background) renderProgress();
            if (tracker.remaining === 0) {
              await tryReassemble(tracker);
            }
          } catch (error) {
            console.warn('分块下载失败', tracker.item.path, chunk.key, error);
            state.chunkLoaded.set(chunk.key, 0);
            if (!tracker.failed) {
              tracker.failed = true;
              failedItems.push({ item: tracker.item, error });
            }
            if (!background) renderProgress();
          }
          continue;
        }

        const { item } = task;
        state.itemLoaded.set(item.url, 0);
        if (!background) renderProgress();
        try {
          await fetcher(item.url, item.label, {
            refresh: isRetry,
            asBlob: false,
            storeInCache: true,
            discardBody: true,
            expectedBytes: item.bytes,
            onProgress(received, contentLength) {
              if (contentLength > 0) state.itemTotal.set(item.url, Math.max(item.bytes, contentLength));
              state.itemLoaded.set(item.url, received);
              if (!background) renderProgress();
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
          if (!background) renderProgress();
        }
      }
    }

    const workerCount = Math.max(1, Math.min(workerConcurrency, tasks.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return { stopForQuota, failedItems, requested: orderedItems.length };
  }

  return new Promise((resolve) => {
    let finished = false;
    function enterGame(meta) {
      if (finished) return;
      finished = true;
      gate.hidden = true;
      onReady();
      if (fastStartActive && backgroundItems.length > 0 && !meta.onDemandFallback) {
        const bgStatus = { active: true, done: false, cachedCount: state.cachedSet.size, totalCount: manifest.length };
        const bgPromise = executeItems(backgroundItems, { isRetry: false, workerConcurrency: 2, background: true })
          .then((bgRes) => {
            bgStatus.active = false;
            bgStatus.done = bgRes.failedItems.length === 0 && !bgRes.stopForQuota;
            bgStatus.cachedCount = state.cachedSet.size;
            return bgStatus;
          })
          .catch(() => {
            bgStatus.active = false;
            return bgStatus;
          });
        onBackgroundReady?.({ status: bgStatus, promise: bgPromise });
      }
      resolve(meta);
    }

    async function runBatch(items, isRetry) {
      if (state.running || finished) return;
      if (isRetry) {
        resetCacheWriteLimit();
        const freshStatus = await inspectCacheStatus(manifest);
        for (const u of freshStatus.cachedSet) {
          state.cachedSet.add(u);
          const m = manifest.find((x) => x.url === u);
          if (m) state.itemLoaded.set(u, state.itemTotal.get(u) || m.bytes);
        }
        if (canUseChunks) {
          const freshChunks = await listCachedChunkKeys();
          state.cachedChunkKeys.clear();
          for (const k of freshChunks) state.cachedChunkKeys.add(k);
        }
        if (!freshStatus.readAvailable) {
          startButton.hidden = true;
          if (continueButton) continueButton.hidden = false;
          retryButton.textContent = '重新检测缓存';
          retryButton.hidden = false;
          renderProgress('当前环境不支持本地离线缓存。', '');
          return;
        }
        const gateComplete = gateManifest.every((m) => state.cachedSet.has(m.url));
        if (gateComplete) {
          enterGame({ skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME, count: gateManifest.length, fastStart: fastStartActive });
          return;
        }
      }

      const batchStart = performance.now();
      state.running = true;
      state.failed = [];
      state.storageLimited = false;
      startButton.hidden = true;
      retryButton.hidden = true;
      retryButton.textContent = '重试失败项';
      if (continueButton) continueButton.hidden = true;
      if (noteLine) noteLine.hidden = true;
      progressWrap.hidden = false;
      renderProgress();

      const { stopForQuota, failedItems, requested } = await executeItems(items, {
        isRetry,
        workerConcurrency: concurrency,
        background: false,
      });
      state.failed = failedItems;
      state.running = false;
      recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
        requested,
        cached: state.cachedSet.size,
        failed: state.failed.length,
        usedChunkedDownload: Boolean(chunkManifest),
        fastStart: fastStartActive,
      });

      if (stopForQuota || isCacheWriteLimited()) {
        if (noteLine) {
          noteLine.hidden = false;
          noteLine.textContent = '已停止继续预下载，已缓存的资源仍可直接使用。';
        }
        if (continueButton) continueButton.hidden = false;
        retryButton.textContent = '重试下载';
        retryButton.hidden = false;
        renderProgress('本地存储空间不足，已暂停预下载。', '可按场景加载继续玩，或清理空间后重试。');
        return;
      }

      if (state.failed.length > 0) {
        console.warn('本次下载失败项:', state.failed.map((f) => f.item.path));
        retryButton.textContent = '重试失败项';
        retryButton.hidden = false;
        renderProgress('下载失败，请检查网络后重试。', '');
        return;
      }

      enterGame({
        skipped: false,
        reusedCache: false,
        cacheName: ASSET_CACHE_NAME,
        count: gateManifest.length,
        usedChunkedDownload: Boolean(chunkManifest),
        fastStart: fastStartActive,
      });
    }

    startButton.addEventListener('click', () => {
      void runBatch(gateManifest, false);
    });
    retryButton.addEventListener('click', () => {
      const retryItems = state.storageLimited
        ? gateManifest.filter((item) => !state.cachedSet.has(item.url))
        : (state.failed.length ? state.failed.map((f) => f.item) : gateManifest);
      void runBatch(retryItems, true);
    });
    continueButton?.addEventListener('click', () => {
      enterGame({
        skipped: false,
        reusedCache: false,
        onDemandFallback: true,
        cachedCount: state.cachedSet.size,
        cacheName: ASSET_CACHE_NAME,
      });
    });
  });
}
