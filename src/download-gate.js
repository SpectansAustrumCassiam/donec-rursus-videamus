import {
  ASSET_CACHE_NAME,
  getGameAssetManifest,
  inspectCacheStatus,
  isCacheWriteLimited,
  resetCacheWriteLimit,
} from './asset-cache.js';
import { fetchAsset } from './art/source-gltf.js';
import { recordTiming } from './perf-timing.js';

const DOWNLOAD_CONCURRENCY = 6;

export async function runDownloadGate({
  onReady,
  onWarmStart = null,
  priorityPaths = [],
  concurrency = DOWNLOAD_CONCURRENCY,
  manifest = getGameAssetManifest(),
  fetcher = fetchAsset,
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

  const state = {
    running: false,
    cachedSet: new Set(initialStatus.cachedSet),
    failed: [],
    itemLoaded: new Map(),
    itemTotal: new Map(),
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

  for (const item of manifest) {
    const done = state.cachedSet.has(item.url);
    state.itemTotal.set(item.url, item.bytes);
    state.itemLoaded.set(item.url, done ? item.bytes : 0);
  }
  maybeTriggerWarmStart();

  function computeTotals() {
    let loaded = 0;
    let total = 0;
    for (const item of manifest) {
      const itemTot = Math.max(state.itemTotal.get(item.url) || item.bytes, state.itemLoaded.get(item.url) || 0);
      total += itemTot;
      loaded += state.itemLoaded.get(item.url) || 0;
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

  if (initialStatus.cachedCount > 0) {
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
          if (m) state.itemLoaded.set(u, m.bytes);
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

      // 首幕核心资源优先，其余按 LPT（大文件优先）调度：首幕齐备后即可在遮罩下并行准备首帧，不提前放行
      const queue = items
        .filter((item) => !state.cachedSet.has(item.url))
        .sort((a, b) => {
          const ap = prioritySet.has(a.path) ? 1 : 0;
          const bp = prioritySet.has(b.path) ? 1 : 0;
          if (ap !== bp) return bp - ap;
          return (b.bytes || 0) - (a.bytes || 0);
        });
      let cursor = 0;
      let stopForQuota = false;

      async function worker() {
        while (cursor < queue.length && !stopForQuota) {
          const item = queue[cursor++];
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

      const workerCount = Math.max(1, Math.min(concurrency, queue.length));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      state.running = false;
      recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
        requested: queue.length,
        cached: state.cachedSet.size,
        failed: state.failed.length,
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

      enterGame({ skipped: false, reusedCache: false, cacheName: ASSET_CACHE_NAME, count: manifest.length });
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
