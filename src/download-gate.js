import {
  ASSET_CACHE_NAME,
  getGameAssetManifest,
  inspectCacheStatus,
  isCacheWriteLimited,
  resetCacheWriteLimit,
} from './asset-cache.js';
import { fetchAsset } from './art/source-gltf.js';

const DOWNLOAD_CONCURRENCY = 4;

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export async function runDownloadGate({
  onReady,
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
    activeLabels: new Set(),
    storageLimited: !initialStatus.readAvailable || initialStatus.writeLimited,
  };

  for (const item of manifest) {
    const done = state.cachedSet.has(item.url);
    state.itemTotal.set(item.url, item.bytes);
    state.itemLoaded.set(item.url, done ? item.bytes : 0);
  }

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

  function renderProgress(errorMessage = null, detailOverride = null) {
    const { loaded, total, percent, doneCount, totalCount } = computeTotals();
    if (progressBar) {
      progressBar.style.width = `${percent}%`;
      progressBar.setAttribute('aria-valuenow', String(percent));
    }
    if (errorMessage) {
      statusLine.textContent = errorMessage;
      detailLine.textContent = detailOverride ?? `已完成 ${doneCount} / ${totalCount} 项（${formatMB(loaded)} / ${formatMB(total)} MB），点击下方按钮仅重试失败项`;
      return;
    }
    if (state.running) {
      const labels = [...state.activeLabels].slice(0, 3).join('、');
      statusLine.textContent = `正在下载游戏资源 ${percent}%（${doneCount} / ${totalCount} 项 · ${formatMB(loaded)} / ${formatMB(total)} MB）`;
      detailLine.textContent = labels ? `当前下载：${labels}` : '正在准备资源…';
    } else if (doneCount > 0) {
      statusLine.textContent = `已缓存同版本资源 ${doneCount} / ${totalCount} 项（${formatMB(loaded)} / ${formatMB(total)} MB）`;
      detailLine.textContent = '点击下载剩余游戏资源后自动进入游戏';
    } else {
      statusLine.textContent = `共 ${totalCount} 项原版资源（约 ${formatMB(total)} MB）`;
      detailLine.textContent = '';
    }
  }

  if (initialStatus.cachedCount > 0) {
    progressWrap.hidden = false;
  }

  // 初始即不支持 Cache Storage 时：不把 253MB 塞进 JS 内存，直接给出可恢复的「按场景加载继续玩」与重试选项
  if (!initialStatus.readAvailable) {
    startButton.hidden = true;
    if (continueButton) continueButton.hidden = false;
    if (retryButton) {
      retryButton.textContent = '重新检测缓存';
      retryButton.hidden = false;
    }
    if (noteLine) {
      noteLine.hidden = false;
      noteLine.textContent = '当前环境不支持本地离线缓存，无法提前下载全部资源；可按场景实时加载继续游玩。';
    }
    renderProgress('当前浏览器环境不支持本地离线缓存。', '点击“按场景加载继续玩”可直接进入游戏，不会占用全量内存。');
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
          renderProgress('当前浏览器环境仍不支持本地离线缓存。', '点击“按场景加载继续玩”可直接进入游戏。');
          return;
        }
        if (freshStatus.complete) {
          enterGame({ skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME, count: manifest.length });
          return;
        }
      }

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

      const queue = items.filter((item) => !state.cachedSet.has(item.url));
      let cursor = 0;
      let stopForQuota = false;

      async function worker() {
        while (cursor < queue.length && !stopForQuota) {
          const item = queue[cursor++];
          state.activeLabels.add(item.label);
          state.itemLoaded.set(item.url, 0);
          renderProgress();
          try {
            await fetcher(item.url, item.label, {
              refresh: isRetry,
              asBlob: false,
              storeInCache: true,
              onProgress(received, contentLength) {
                if (contentLength > 0) state.itemTotal.set(item.url, Math.max(item.bytes, contentLength));
                state.itemLoaded.set(item.url, received);
                renderProgress();
              },
            });
            if (isCacheWriteLimited()) {
              // 写入磁盘配额不足：立即停止全量预下载，不让剩余资产常驻 JS 内存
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
          } catch (error) {
            state.itemLoaded.set(item.url, 0);
            state.failed.push({ item, error });
          } finally {
            state.activeLabels.delete(item.label);
            renderProgress();
          }
        }
      }

      const workerCount = Math.max(1, Math.min(concurrency, queue.length));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      state.running = false;

      if (stopForQuota || isCacheWriteLimited()) {
        if (noteLine) {
          noteLine.hidden = false;
          noteLine.textContent = '已停止继续全量预下载，避免占用过多内存；已写入缓存的资源仍可直接使用。';
        }
        if (continueButton) continueButton.hidden = false;
        retryButton.textContent = '重试下载';
        retryButton.hidden = false;
        renderProgress(
          '本地存储空间不足，已暂停全量预下载。',
          `已缓存 ${state.cachedSet.size} / ${manifest.length} 项（可直接使用），可按场景加载继续玩或清理空间后重试。`,
        );
        return;
      }

      if (state.failed.length > 0) {
        const failedLabels = [...new Set(state.failed.map((f) => f.item.label))].slice(0, 4).join('、');
        const suffix = state.failed.length > 4 ? ` 等 ${state.failed.length} 项` : '';
        retryButton.textContent = '重试失败项';
        retryButton.hidden = false;
        renderProgress(`${failedLabels}${suffix}下载失败，请检查网络后重试。`);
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
