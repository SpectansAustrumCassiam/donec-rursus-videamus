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
  priorityPaths = [],
  concurrency = DOWNLOAD_CONCURRENCY,
  manifest = getGameAssetManifest(),
  fetcher = fetchAsset,
  useChunkedDownload = !(typeof import.meta !== 'undefined' && import.meta.env?.DEV),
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

  const hasLargeAssets = manifest.some((item) => item.bytes >= 4 * 1024 * 1024);
  const canUseChunks = Boolean(
    useChunkedDownload &&
    fetcher === fetchAsset &&
    initialStatus.readAvailable &&
    (chunkManifestOverride || hasLargeAssets),
  );
  const chunkManifest = canUseChunks
    ? (chunkManifestOverride ?? await fetchChunkManifest(chunkBase))
    : null;
  const cachedChunkKeys = chunkManifest ? await listCachedChunkKeys() : new Set();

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

  const prioritySet = new Set(priorityPaths);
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

  for (const item of manifest) {
    const done = state.cachedSet.has(item.url);
    const chunkEntry = getChunkEntry(item);
    if (chunkEntry) {
      const totalWire = chunkEntry.chunks.reduce((s, c) => s + c.wireBytes, 0);
      state.itemTotal.set(item.url, totalWire);
      let verifiedWire = 0;
      for (const c of chunkEntry.chunks) {
        const cDone = done || state.cachedChunkKeys.has(c.key);
        const bytes = cDone ? c.wireBytes : 0;
        state.chunkLoaded.set(c.key, bytes);
        verifiedWire += bytes;
      }
      state.itemLoaded.set(item.url, done ? totalWire : verifiedWire);
    } else {
      state.itemTotal.set(item.url, item.bytes);
      state.itemLoaded.set(item.url, done ? item.bytes : 0);
    }
  }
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
    const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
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

  return new Promise((resolve) => {
    let finished = false;
    function enterGame(meta) {
      if (finished) return;
      finished = true;
      gate.hidden = true;
      onReady();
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
        if (chunkManifest) {
          const freshChunks = await listCachedChunkKeys();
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
        if (freshStatus.complete) {
          enterGame({ skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME, count: manifest.length });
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

      // 首幕核心资源优先，其余按 LPT（大文件优先）调度；
      // 大文件展开为独立的 2 MiB 内容寻址分块任务，按文件逐个聚拢完成并流式重组落盘，不占多份内存
      const orderedItems = items
        .filter((item) => !state.cachedSet.has(item.url))
        .sort((a, b) => {
          const ap = prioritySet.has(a.path) ? 1 : 0;
          const bp = prioritySet.has(b.path) ? 1 : 0;
          if (ap !== bp) return bp - ap;
          return (b.bytes || 0) - (a.bytes || 0);
        });

      const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
      const tasks = [];
      const pendingReassembly = new Map();

      for (const item of orderedItems) {
        const chunkEntry = getChunkEntry(item);
        if (chunkEntry) {
          const remainingChunks = chunkEntry.chunks.filter((c) => !state.cachedChunkKeys.has(c.key));
          const tracker = {
            item,
            chunkEntry,
            remaining: remainingChunks.length,
            failed: false,
            reassembling: false,
          };
          pendingReassembly.set(item.url, tracker);
          if (remainingChunks.length === 0) {
            tasks.push({ kind: 'reassemble', item, chunkEntry, tracker });
          } else {
            for (const chunk of remainingChunks) {
              tasks.push({ kind: 'chunk', item, chunk, chunkEntry, tracker });
            }
          }
        } else {
          tasks.push({ kind: 'file', item });
        }
      }

      let cursor = 0;
      let stopForQuota = false;

      async function tryReassemble(tracker) {
        if (tracker.reassembling || tracker.failed || tracker.remaining > 0 || stopForQuota) return;
        tracker.reassembling = true;
        try {
          const res = await reassembleChunkedAsset(tracker.chunkEntry, tracker.item.url);
          if (res.quotaExceeded || isCacheWriteLimited()) {
            stopForQuota = true;
            state.storageLimited = true;
            state.failed.push({ item: tracker.item, error: new Error('本地存储空间不足') });
            return;
          }
          const totalWire = state.itemTotal.get(tracker.item.url) || tracker.item.bytes;
          state.itemLoaded.set(tracker.item.url, totalWire);
          state.cachedSet.add(tracker.item.url);
          maybeTriggerWarmStart();
        } catch (error) {
          console.warn('分块重组失败', tracker.item.path, error);
          tracker.failed = true;
          state.failed.push({ item: tracker.item, error });
        } finally {
          renderProgress();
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
            if (state.cachedChunkKeys.has(chunk.key)) {
              tracker.remaining = Math.max(0, tracker.remaining - 1);
              if (tracker.remaining === 0) await tryReassemble(tracker);
              continue;
            }
            const chunkUrl = canonicalAssetUrl(new URL(chunkBase + chunk.path, originBase).href);
            try {
              const res = await downloadAndVerifyChunk(chunk, chunkUrl, {
                refresh: isRetry,
                onProgress(received) {
                  state.chunkLoaded.set(chunk.key, Math.min(received, chunk.wireBytes));
                  renderProgress();
                },
              });
              if (res.quotaExceeded || isCacheWriteLimited()) {
                stopForQuota = true;
                state.storageLimited = true;
                state.chunkLoaded.set(chunk.key, 0);
                if (!tracker.failed) {
                  tracker.failed = true;
                  state.failed.push({ item: tracker.item, error: new Error('本地存储空间不足') });
                }
                break;
              }
              state.cachedChunkKeys.add(chunk.key);
              state.chunkLoaded.set(chunk.key, chunk.wireBytes);
              tracker.remaining = Math.max(0, tracker.remaining - 1);
              renderProgress();
              if (tracker.remaining === 0) {
                await tryReassemble(tracker);
              }
            } catch (error) {
              console.warn('分块下载失败', tracker.item.path, chunk.key, error);
              state.chunkLoaded.set(chunk.key, 0);
              if (!tracker.failed) {
                tracker.failed = true;
                state.failed.push({ item: tracker.item, error });
              }
              renderProgress();
            }
            continue;
          }

          // Standard unchunked small asset (< 4 MiB)
          const { item } = task;
          state.itemLoaded.set(item.url, 0);
          renderProgress();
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
                renderProgress();
              },
            });
            if (isCacheWriteLimited()) {
              stopForQuota = true;
              state.storageLimited = true;
              state.itemLoaded.set(item.url, 0);
              state.failed.push({ item, error: new Error('本地存储空间不足') });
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
            state.failed.push({ item, error });
          } finally {
            renderProgress();
          }
        }
      }

      const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      state.running = false;
      recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
        requested: orderedItems.length,
        cached: state.cachedSet.size,
        failed: state.failed.length,
        usedChunkedDownload: Boolean(chunkManifest),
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
        count: manifest.length,
        usedChunkedDownload: Boolean(chunkManifest),
      });
    }

    startButton.addEventListener('click', () => {
      void runBatch(manifest, false);
    });
    retryButton.addEventListener('click', () => {
      const retryItems = state.storageLimited
        ? manifest.filter((item) => !state.cachedSet.has(item.url))
        : (state.failed.length ? state.failed.map((f) => f.item) : manifest);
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
