import {
  ASSET_CACHE_NAME,
  getGameAssetManifest,
  inspectCacheStatus,
  isStorageDegraded,
} from './asset-cache.js';
import { fetchAsset } from './art/source-gltf.js';

const DOWNLOAD_CONCURRENCY = 4;

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export async function runDownloadGate({ onReady, concurrency = DOWNLOAD_CONCURRENCY } = {}) {
  const gate = document.getElementById('download-gate');
  const startButton = document.getElementById('download-start');
  const retryButton = document.getElementById('download-retry');
  const progressWrap = document.getElementById('download-progress-wrap');
  const progressBar = document.getElementById('download-progress-bar');
  const statusLine = document.getElementById('download-status');
  const detailLine = document.getElementById('download-detail');
  const noteLine = document.getElementById('download-note');

  // Offline single-file build (file://) does not perform network pre-download.
  if (!gate || location.protocol === 'file:') {
    if (gate) gate.hidden = true;
    onReady();
    return { skipped: true, cacheName: ASSET_CACHE_NAME };
  }

  const manifest = getGameAssetManifest();
  const initialStatus = await inspectCacheStatus(manifest);

  // Resume / same-version cache hit: skip re-downloading and enter immediately.
  if (initialStatus.complete) {
    gate.hidden = true;
    onReady();
    return { skipped: false, reusedCache: true, cacheName: ASSET_CACHE_NAME };
  }

  gate.hidden = false;
  if (initialStatus.degraded && noteLine) {
    noteLine.hidden = false;
    noteLine.textContent = '当前环境不支持持久离线缓存，将使用临时内存缓存，刷新后需重新下载。';
  }

  const state = {
    running: false,
    cachedSet: new Set(initialStatus.cachedSet),
    failed: [],
    itemLoaded: new Map(),
    itemTotal: new Map(),
    activeLabels: new Set(),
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

  function renderProgress(errorMessage = null) {
    const { loaded, total, percent, doneCount, totalCount } = computeTotals();
    if (progressBar) {
      progressBar.style.width = `${percent}%`;
      progressBar.setAttribute('aria-valuenow', String(percent));
    }
    if (errorMessage) {
      statusLine.textContent = errorMessage;
      detailLine.textContent = `已完成 ${doneCount} / ${totalCount} 项（${formatMB(loaded)} / ${formatMB(total)} MB），点击下方按钮仅重试失败项`;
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
  renderProgress();

  return new Promise((resolve) => {
    async function runBatch(items, isRetry) {
      if (state.running) return;
      state.running = true;
      state.failed = [];
      startButton.hidden = true;
      retryButton.hidden = true;
      progressWrap.hidden = false;
      renderProgress();

      const queue = items.filter((item) => !state.cachedSet.has(item.url));
      let cursor = 0;

      async function worker() {
        while (cursor < queue.length) {
          const item = queue[cursor++];
          state.activeLabels.add(item.label);
          state.itemLoaded.set(item.url, 0);
          renderProgress();
          try {
            await fetchAsset(item.url, item.label, {
              refresh: isRetry,
              asBlob: false,
              storeInCache: true,
              onProgress(received, contentLength) {
                if (contentLength > 0) state.itemTotal.set(item.url, Math.max(item.bytes, contentLength));
                state.itemLoaded.set(item.url, received);
                renderProgress();
              },
            });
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

      if (isStorageDegraded() && noteLine) {
        noteLine.hidden = false;
        noteLine.textContent = '本地离线缓存空间受限，部分资源已转入临时内存缓存，仍可正常游玩。';
      }

      if (state.failed.length > 0) {
        const failedLabels = [...new Set(state.failed.map((f) => f.item.label))].slice(0, 4).join('、');
        const suffix = state.failed.length > 4 ? ` 等 ${state.failed.length} 项` : '';
        retryButton.hidden = false;
        renderProgress(`${failedLabels}${suffix}下载失败，请检查网络后重试。`);
        return;
      }

      gate.hidden = true;
      onReady();
      resolve({ skipped: false, reusedCache: false, cacheName: ASSET_CACHE_NAME, count: manifest.length });
    }

    startButton.addEventListener('click', () => {
      void runBatch(manifest, false);
    });
    retryButton.addEventListener('click', () => {
      const retryItems = state.failed.map((f) => f.item);
      void runBatch(retryItems.length ? retryItems : manifest, true);
    });
  });
}
