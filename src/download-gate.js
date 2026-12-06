import {
  ASSET_CACHE_NAME,
  canonicalAssetUrl,
  getGameAssetManifest,
  inspectCacheStatus,
  isCacheWriteLimited,
  resetCacheWriteLimit,
} from './asset-cache.js';
import { fetchAsset } from './art/source-gltf.js';
import { downloadAndUnpackLosslessPack } from './lossless-pack.js';
import { LOSSLESS_PACK } from './lossless-pack-manifest.js';
import { recordTiming } from './perf-timing.js';

const DOWNLOAD_CONCURRENCY = 4;

export async function runDownloadGate({
  onReady,
  onWarmStart = null,
  priorityPaths = [],
  concurrency = DOWNLOAD_CONCURRENCY,
  manifest = getGameAssetManifest(),
  fetcher = fetchAsset,
  useLosslessPack = !(typeof import.meta !== 'undefined' && import.meta.env?.DEV),
  packBase = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './',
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

  const urlByPath = new Map(manifest.map((item) => [item.path, item.url]));
  const packEntryPaths = new Set(LOSSLESS_PACK.entries.map((e) => e.path));
  const packManifestItems = manifest.filter((item) => packEntryPaths.has(item.path));
  const canUsePack = Boolean(
    useLosslessPack &&
    fetcher === fetchAsset &&
    typeof globalThis.DecompressionStream === 'function' &&
    packManifestItems.length === LOSSLESS_PACK.entries.length,
  );

  const state = {
    running: false,
    cachedSet: new Set(initialStatus.cachedSet),
    failed: [],
    itemLoaded: new Map(),
    itemTotal: new Map(),
    packActive: false,
    packLoaded: 0,
    packTotal: LOSSLESS_PACK.packBytes,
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
      if (state.packActive && packEntryPaths.has(item.path)) continue;
      const itemTot = Math.max(state.itemTotal.get(item.url) || item.bytes, state.itemLoaded.get(item.url) || 0);
      total += itemTot;
      loaded += state.itemLoaded.get(item.url) || 0;
    }
    if (state.packActive) {
      const pTot = Math.max(state.packTotal, state.packLoaded);
      total += pTot;
      loaded += state.packLoaded;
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

      const uncachedPackItems = items.filter((item) => packEntryPaths.has(item.path) && !state.cachedSet.has(item.url));
      const shouldUsePack = canUsePack && (
        uncachedPackItems.length >= 2 ||
        uncachedPackItems.some((item) => item.path === 'models/龙椅.glb')
      );
      state.packActive = shouldUsePack;
      state.packLoaded = 0;
      state.packTotal = LOSSLESS_PACK.packBytes;
      renderProgress();

      // 首幕核心资源优先，其余按 LPT（大文件优先）调度；可压缩的 15 项由单一无损包并行流式解压落盘
      const individualItems = items
        .filter((item) => !state.cachedSet.has(item.url) && (!shouldUsePack || !packEntryPaths.has(item.path)))
        .sort((a, b) => {
          const ap = prioritySet.has(a.path) ? 1 : 0;
          const bp = prioritySet.has(b.path) ? 1 : 0;
          if (ap !== bp) return bp - ap;
          return (b.bytes || 0) - (a.bytes || 0);
        });

      const queue = [...individualItems];
      let cursor = 0;
      let stopForQuota = false;

      async function runSingleItem(item) {
        state.itemLoaded.set(item.url, 0);
        renderProgress();
        try {
          await fetcher(item.url, item.label, {
            refresh: isRetry,
            asBlob: false,
            storeInCache: true,
            discardBody: true,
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
            return;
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

      async function runPackJob() {
        const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
        const packUrl = canonicalAssetUrl(new URL(packBase + LOSSLESS_PACK.packPath, originBase).href);
        try {
          const result = await downloadAndUnpackLosslessPack({
            packUrl,
            packBytes: LOSSLESS_PACK.packBytes,
            entries: LOSSLESS_PACK.entries,
            urlByPath,
            cachedSet: state.cachedSet,
            refresh: isRetry,
            onProgress(received, total) {
              state.packLoaded = received;
              if (total > 0) state.packTotal = Math.max(LOSSLESS_PACK.packBytes, total);
              renderProgress();
            },
            onEntryCached(_path, targetUrl, bytes) {
              state.itemTotal.set(targetUrl, bytes);
              state.itemLoaded.set(targetUrl, bytes);
              maybeTriggerWarmStart();
            },
          });
          if (result.quotaExceeded || isCacheWriteLimited()) {
            stopForQuota = true;
            state.storageLimited = true;
            state.failed.push({ item: uncachedPackItems[0], error: new Error('本地存储空间不足') });
          } else {
            state.packLoaded = state.packTotal;
          }
        } catch (error) {
          // 无损包不可用或中断时自动回落到单文件续传队列，确保绝不卡死
          console.warn('无损资源包拉取失败，回退逐项下载', error);
          state.packActive = false;
          for (const item of uncachedPackItems) {
            if (!state.cachedSet.has(item.url)) queue.push(item);
          }
        } finally {
          renderProgress();
        }
      }

      async function worker() {
        while (cursor < queue.length && !stopForQuota) {
          const item = queue[cursor++];
          await runSingleItem(item);
        }
      }

      const packPromise = shouldUsePack ? runPackJob() : Promise.resolve();
      const individualWorkers = Math.max(1, Math.min(shouldUsePack ? Math.max(1, concurrency - 1) : concurrency, Math.max(1, queue.length)));
      await Promise.all([packPromise, ...Array.from({ length: individualWorkers }, () => worker())]);
      // Drain any fallback items appended if pack failed
      if (!stopForQuota && cursor < queue.length) {
        const drainWorkers = Math.max(1, Math.min(concurrency, queue.length - cursor));
        await Promise.all(Array.from({ length: drainWorkers }, () => worker()));
      }

      state.running = false;
      recordTiming('download', isRetry ? 'retry-batch' : 'initial-batch', performance.now() - batchStart, {
        requested: items.length,
        cached: state.cachedSet.size,
        failed: state.failed.length,
        usedLosslessPack: shouldUsePack && state.packActive,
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
        usedLosslessPack: shouldUsePack && state.packActive,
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
