import {
  canonicalAssetUrl,
  deleteCachedAsset,
  deleteCachedChunks,
  isCacheWriteLimited,
  readCachedChunk,
  writeCachedChunk,
  writeCachedStream,
} from './asset-cache.js';
import { getModelTimeouts, withTimeout } from './art/source-gltf.js';

const CHUNK_RETRY_BACKOFF_MS = [300, 800, 1800, 3500];
const LOW_SPEED_MIN_BYTES_PER_SEC = 16 * 1024; // 16 KiB/s
const LOW_SPEED_GRACE_MS = 4000;
const LOW_SPEED_WINDOW_MS = 12000;

export async function sha256Hex(bytes) {
  const buf = bytes instanceof ArrayBuffer
    ? bytes
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function gunzipBytes(compressedUint8) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('DecompressionStream unavailable');
  }
  const stream = new Response(compressedUint8).body.pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

// Download a single content-addressed 2 MiB chunk, distinguish stall vs continuous low-speed,
// decompress if .gz, verify exact rawBytes + SHA-256, and persist to CHUNK_CACHE_NAME.
export async function downloadAndVerifyChunk(chunk, chunkUrl, {
  refresh = false,
  onProgress = null,
  lowSpeedMinBps = LOW_SPEED_MIN_BYTES_PER_SEC,
  lowSpeedGraceMs = LOW_SPEED_GRACE_MS,
  lowSpeedWindowMs = LOW_SPEED_WINDOW_MS,
} = {}) {
  // Fast hit: already verified & persisted on disk from an earlier interrupted run or page refresh
  if (!refresh) {
    const existing = await readCachedChunk(chunk.key);
    if (existing && existing.byteLength === chunk.rawBytes) {
      onProgress?.(chunk.wireBytes, chunk.wireBytes);
      return { reused: true, retries: 0 };
    }
  }

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const { responseMs, stallMs } = getModelTimeouts();
    const chunkStallMs = Math.min(stallMs, 15000);
    let lowSpeedTimer = null;
    try {
      const fresh = refresh || attempt > 0;
      const reqUrl = fresh ? chunkUrl + (chunkUrl.includes('?') ? '&' : '?') + 'retry=' + Date.now() : chunkUrl;
      const response = await withTimeout(
        fetch(reqUrl, { cache: fresh ? 'reload' : 'default', signal: controller.signal }),
        `分块 ${chunk.key}`,
        responseMs,
      );
      if (!response.ok) {
        const err = new Error(`分块 ${chunk.key}: HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }
      if (response.status === 206) {
        throw Object.assign(new Error(`分块 ${chunk.key}: 非预期 HTTP 206`), { reason: 'unexpected_206' });
      }

      const startedAt = performance.now();
      let received = 0;
      const chunks = [];
      let lowSpeedAbortReason = null;

      if (!response.body?.getReader) {
        const ab = await withTimeout(response.arrayBuffer(), `分块 ${chunk.key}`, chunkStallMs);
        received = ab.byteLength;
        chunks.push(new Uint8Array(ab));
        onProgress?.(Math.min(received, chunk.wireBytes), chunk.wireBytes);
      } else {
        const reader = response.body.getReader();
        // Continuous low-speed watchdog (distinct from zero-byte stall)
        lowSpeedTimer = setInterval(() => {
          const elapsed = performance.now() - startedAt;
          if (elapsed < lowSpeedGraceMs + lowSpeedWindowMs) return;
          const avgBps = received / (elapsed / 1000);
          if (avgBps < lowSpeedMinBps) {
            lowSpeedAbortReason = `连续低速 (${Math.round(avgBps / 1024)} KiB/s)`;
            controller.abort();
            reader.cancel().catch(() => {});
          }
        }, 1000);
        try {
          while (true) {
            const { done, value } = await withTimeout(reader.read(), `分块 ${chunk.key}`, chunkStallMs);
            if (done) break;
            if (!value?.byteLength) continue;
            chunks.push(value);
            received += value.byteLength;
            onProgress?.(Math.min(received, chunk.wireBytes), chunk.wireBytes);
          }
        } catch (err) {
          controller.abort();
          reader.cancel().catch(() => {});
          if (lowSpeedAbortReason) {
            throw Object.assign(new Error(`分块 ${chunk.key}: ${lowSpeedAbortReason}`), { reason: 'low_speed' });
          }
          throw Object.assign(err, { reason: err.reason || 'stall' });
        } finally {
          clearInterval(lowSpeedTimer);
          lowSpeedTimer = null;
          try { reader.releaseLock(); } catch {}
        }
      }

      if (received !== chunk.wireBytes) {
        throw Object.assign(
          new Error(`分块 ${chunk.key}: 传输字节数不匹配 (${received}/${chunk.wireBytes})`),
          { reason: 'incomplete' },
        );
      }

      let wireBytes;
      if (chunks.length === 1) {
        wireBytes = chunks[0];
      } else {
        wireBytes = new Uint8Array(received);
        let pos = 0;
        for (const c of chunks) { wireBytes.set(c, pos); pos += c.byteLength; }
      }

      const rawBytes = chunk.gz ? await gunzipBytes(wireBytes) : wireBytes;
      if (rawBytes.byteLength !== chunk.rawBytes) {
        throw Object.assign(
          new Error(`分块 ${chunk.key}: 解压长度不匹配 (${rawBytes.byteLength}/${chunk.rawBytes})`),
          { reason: 'corrupt' },
        );
      }
      const actualHash = await sha256Hex(rawBytes);
      if (actualHash !== chunk.sha256) {
        throw Object.assign(
          new Error(`分块 ${chunk.key}: SHA-256 校验失败`),
          { reason: 'hash_mismatch' },
        );
      }

      const wrote = await writeCachedChunk(chunk.key, rawBytes);
      if (!wrote || isCacheWriteLimited()) {
        return { reused: false, retries: attempt, quotaExceeded: true };
      }
      onProgress?.(chunk.wireBytes, chunk.wireBytes);
      return { reused: false, retries: attempt, quotaExceeded: false };
    } catch (error) {
      if (lowSpeedTimer) clearInterval(lowSpeedTimer);
      controller.abort();
      const transient = !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
      if (!transient || attempt >= CHUNK_RETRY_BACKOFF_MS.length) throw error;
      console.warn(`分块重试 (${attempt + 1}/${CHUNK_RETRY_BACKOFF_MS.length}):`, error.message);
      await new Promise((r) => setTimeout(r, CHUNK_RETRY_BACKOFF_MS[attempt]));
    }
  }
}

// Reassemble a chunked large asset into the main Cache Storage by streaming ONE 2 MiB chunk at a time
// (never holding a 52 MiB dragon throne or multiple large assets in JS RAM simultaneously),
// then delete the temporary chunks from CHUNK_CACHE_NAME to reclaim disk space.
export async function reassembleChunkedAsset(entry, targetUrl) {
  let chunkIndex = 0;
  let assembledBytes = 0;
  let streamErr = null;

  const stream = new ReadableStream({
    async pull(controller) {
      try {
        if (chunkIndex >= entry.chunks.length) {
          controller.close();
          return;
        }
        const meta = entry.chunks[chunkIndex++];
        const buf = await readCachedChunk(meta.key);
        if (!buf || buf.byteLength !== meta.rawBytes) {
          const err = Object.assign(new Error(`重组缺失分块: ${meta.key}`), { isUpstreamStreamError: true });
          streamErr = err;
          controller.error(err);
          return;
        }
        assembledBytes += buf.byteLength;
        controller.enqueue(new Uint8Array(buf));
      } catch (err) {
        if (err && typeof err === 'object') err.isUpstreamStreamError = true;
        streamErr = err;
        controller.error(err);
      }
    },
  });

  let wrote = false;
  try {
    wrote = await writeCachedStream(targetUrl, stream, entry.contentType, entry.bytes, {
      isUpstreamError: () => Boolean(streamErr),
    });
  } catch (err) {
    await deleteCachedAsset(targetUrl);
    throw streamErr ?? err;
  }
  if (streamErr) {
    await deleteCachedAsset(targetUrl);
    throw streamErr;
  }
  if (!wrote || isCacheWriteLimited()) {
    return { quotaExceeded: true };
  }
  if (assembledBytes !== entry.bytes) {
    await deleteCachedAsset(targetUrl);
    throw Object.assign(new Error(`重组总长度不匹配: ${assembledBytes}/${entry.bytes}`), { isUpstreamStreamError: true });
  }

  // Reassembled full asset is verified & safely in main cache -> immediately free temporary chunk entries
  await deleteCachedChunks(entry.chunks.map((c) => c.key));
  return { quotaExceeded: false };
}

export async function fetchChunkManifest(base = './') {
  if (typeof globalThis.DecompressionStream !== 'function' || !globalThis.crypto?.subtle) {
    return null;
  }
  const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
  const url = canonicalAssetUrl(new URL(base + 'assets/chunk-manifest.json', originBase).href);
  try {
    const res = await withTimeout(fetch(url, { cache: 'default' }), '分块清单', 10000);
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || typeof json.files !== 'object') return null;
    return json;
  } catch {
    return null;
  }
}
