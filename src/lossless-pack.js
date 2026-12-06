import {
  deleteCachedAsset,
  isCacheWriteLimited,
  writeCachedStream,
} from './asset-cache.js';
import { getModelTimeouts, withTimeout } from './art/source-gltf.js';

const RETRY_BACKOFF_MS = [300, 800, 1800, 3500];

function parseContentRangeTotal(header) {
  if (!header) return 0;
  const m = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(header);
  if (!m) return 0;
  const total = m[3] === '*' ? 0 : Number(m[3]);
  return Number.isFinite(total) ? total : 0;
}

// Create a single contiguous ReadableStream of compressed bytes for packUrl,
// transparently resuming via HTTP Range: bytes=<offset>- on upstream drops/stalls.
function createResumableCompressedStream(packUrl, { expectedBytes = 0, refresh = false, onProgress = null } = {}) {
  let offset = 0;
  let totalBytes = expectedBytes;
  let retries = 0;
  let currentController = null;
  let currentReader = null;
  let cancelled = false;
  let streamError = null;

  async function openNextResponse() {
    const { responseMs } = getModelTimeouts();
    const fresh = refresh || retries > 0;
    const reqUrl = fresh && offset === 0
      ? packUrl + (packUrl.includes('?') ? '&' : '?') + 'retry=' + Date.now()
      : packUrl;
    const headers = {};
    if (offset > 0) headers.Range = `bytes=${offset}-`;
    currentController = new AbortController();
    const response = await withTimeout(
      fetch(reqUrl, { cache: fresh && offset === 0 ? 'reload' : 'default', headers, signal: currentController.signal }),
      '资源包',
      responseMs,
    );
    if (!response.ok) {
      const err = new Error(`资源包: HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    if (offset > 0 && response.status === 200) {
      // Server ignored Range and sent from byte 0; cannot splice mid-gzip stream cleanly -> fail for clean retry
      currentController.abort();
      const err = new Error('资源包: 服务器不支持续传');
      err.isUpstreamStreamError = true;
      err.noRangeSupport = true;
      throw err;
    }
    if (response.status === 206) {
      const rangeTotal = parseContentRangeTotal(response.headers.get('content-range'));
      if (rangeTotal > 0) totalBytes = rangeTotal;
    } else {
      const cl = Number(response.headers.get('content-length'));
      if (cl > 0 && Number.isInteger(cl)) totalBytes = cl;
    }
    if (!response.body?.getReader) {
      const buf = new Uint8Array(await response.arrayBuffer());
      offset += buf.byteLength;
      onProgress?.(offset, Math.max(totalBytes, offset));
      return { singleChunk: buf };
    }
    currentReader = response.body.getReader();
    return { singleChunk: null };
  }

  const stream = new ReadableStream({
    async pull(controller) {
      while (!cancelled) {
        try {
          if (!currentReader) {
            const { singleChunk } = await openNextResponse();
            if (singleChunk) {
              if (singleChunk.byteLength) controller.enqueue(singleChunk);
              controller.close();
              return;
            }
          }
          const { stallMs } = getModelTimeouts();
          const { done, value } = await withTimeout(currentReader.read(), '资源包', stallMs);
          if (done) {
            try { currentReader.releaseLock(); } catch {}
            currentReader = null;
            if (totalBytes > 0 && offset < totalBytes) {
              throw Object.assign(new Error(`资源包: 传输不完整 (${offset}/${totalBytes})`), { isUpstreamStreamError: true });
            }
            controller.close();
            return;
          }
          if (value?.byteLength) {
            offset += value.byteLength;
            onProgress?.(offset, Math.max(totalBytes, offset));
            controller.enqueue(value);
            return;
          }
        } catch (error) {
          if (currentController) {
            try { currentController.abort(); } catch {}
            currentController = null;
          }
          if (currentReader) {
            currentReader.cancel().catch(() => {});
            try { currentReader.releaseLock(); } catch {}
            currentReader = null;
          }
          const transient = !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
          if (!cancelled && transient && !error?.noRangeSupport && retries < RETRY_BACKOFF_MS.length) {
            const waitMs = RETRY_BACKOFF_MS[retries++];
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          if (error && typeof error === 'object') error.isUpstreamStreamError = true;
          streamError = error;
          controller.error(error);
          return;
        }
      }
    },
    cancel() {
      cancelled = true;
      if (currentController) {
        try { currentController.abort(); } catch {}
        currentController = null;
      }
      if (currentReader) {
        currentReader.cancel().catch(() => {});
        try { currentReader.releaseLock(); } catch {}
        currentReader = null;
      }
    },
  });

  return { stream, getError: () => streamError };
}

// Stream-decompresses core-lossless-pack.gz via native DecompressionStream('gzip') and writes each
// exact original entry directly into Cache Storage without holding the 52 MiB dragon throne in JS RAM.
export async function downloadAndUnpackLosslessPack({
  packUrl,
  packBytes,
  entries,
  urlByPath,
  cachedSet,
  refresh = false,
  onProgress = null,
  onEntryCached = null,
}) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('DecompressionStream unavailable');
  }
  const { stream: compressedStream, getError } = createResumableCompressedStream(packUrl, {
    expectedBytes: packBytes,
    refresh,
    onProgress,
  });

  const decompressed = compressedStream.pipeThrough(new DecompressionStream('gzip'));
  const reader = decompressed.getReader();

  let leftover = null;
  let eof = false;

  async function nextChunk() {
    if (leftover && leftover.byteLength > 0) {
      const chunk = leftover;
      leftover = null;
      return chunk;
    }
    if (eof) return null;
    const { done, value } = await reader.read();
    if (done) {
      eof = true;
      return null;
    }
    return value;
  }

  let unpackedCount = 0;
  try {
    for (const entry of entries) {
      const targetUrl = urlByPath.get(entry.path);
      const needCache = Boolean(targetUrl) && (refresh || !cachedSet.has(targetUrl));
      let remaining = entry.bytes;

      if (!needCache) {
        // Skip bytes for already-cached entry
        while (remaining > 0) {
          const chunk = await nextChunk();
          if (!chunk) throw Object.assign(new Error(`资源包提前结束: ${entry.path}`), { isUpstreamStreamError: true });
          if (chunk.byteLength <= remaining) {
            remaining -= chunk.byteLength;
          } else {
            leftover = chunk.subarray(remaining);
            remaining = 0;
          }
        }
        continue;
      }

      if (isCacheWriteLimited()) {
        await reader.cancel().catch(() => {});
        return { unpackedCount, quotaExceeded: true };
      }

      let entryStreamError = null;
      const entryStream = new ReadableStream({
        async pull(controller) {
          try {
            if (remaining <= 0) {
              controller.close();
              return;
            }
            const chunk = await nextChunk();
            if (!chunk) {
              const err = Object.assign(new Error(`资源包截断: ${entry.path}`), { isUpstreamStreamError: true });
              entryStreamError = err;
              controller.error(err);
              return;
            }
            if (chunk.byteLength <= remaining) {
              remaining -= chunk.byteLength;
              controller.enqueue(chunk);
              if (remaining === 0) controller.close();
            } else {
              const head = chunk.subarray(0, remaining);
              leftover = chunk.subarray(remaining);
              remaining = 0;
              controller.enqueue(head);
              controller.close();
            }
          } catch (err) {
            if (err && typeof err === 'object') err.isUpstreamStreamError = true;
            entryStreamError = err;
            controller.error(err);
          }
        },
      });

      let wrote = false;
      try {
        wrote = await writeCachedStream(targetUrl, entryStream, entry.contentType, entry.bytes, {
          isUpstreamError: () => Boolean(entryStreamError || getError()),
        });
      } catch (err) {
        await deleteCachedAsset(targetUrl);
        throw getError() ?? entryStreamError ?? err;
      }

      if (entryStreamError || getError()) {
        await deleteCachedAsset(targetUrl);
        throw getError() ?? entryStreamError;
      }
      if (!wrote || isCacheWriteLimited()) {
        await reader.cancel().catch(() => {});
        return { unpackedCount, quotaExceeded: true };
      }
      if (remaining !== 0) {
        await deleteCachedAsset(targetUrl);
        throw Object.assign(new Error(`资源包条目不完整: ${entry.path}`), { isUpstreamStreamError: true });
      }

      cachedSet.add(targetUrl);
      unpackedCount++;
      onEntryCached?.(entry.path, targetUrl, entry.bytes);
    }
    return { unpackedCount, quotaExceeded: false };
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}
