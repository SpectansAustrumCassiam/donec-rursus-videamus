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
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import { recordTiming } from './perf-timing.js';

const CHUNK_RETRY_BACKOFF_MS = [300, 800, 1800, 3500];
const PEER_STALL_CHECK_MS = 9000;
const PEER_PROGRESS_THRESHOLD = 3;

// Speed up recovery of a single stuck connection without imposing a short
// deadline on a slow link. Only a first request still waiting for headers is
// eligible, and only when multiple other verified pieces have arrived.
function waitForChunkHeaders(request, label, timeoutMs, readPeerProgress) {
  if (!readPeerProgress || timeoutMs <= PEER_STALL_CHECK_MS) {
    return withTimeout(request, label, timeoutMs);
  }
  const start = readPeerProgress();
  let timer;
  const peerStall = new Promise((_, reject) => {
    timer = setInterval(() => {
      if (readPeerProgress() - start >= PEER_PROGRESS_THRESHOLD) {
        reject(Object.assign(new Error(label + ': 响应卡住，正在重连'), { reason: 'isolated_header_stall' }));
      }
    }, PEER_STALL_CHECK_MS);
  });
  return withTimeout(Promise.race([request, peerStall]), label, timeoutMs)
    .finally(() => clearInterval(timer));
}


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

async function gunzipBytes(compressedUint8, rawSize) {
  if (typeof globalThis.DecompressionStream === 'function') {
    try {
      const stream = new Response(compressedUint8).body.pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      // Some embedded WebViews expose the API without usable gzip streaming.
    }
  }
  // Fixed-size manifest output; the same length and SHA-256 checks follow.
  return gunzipSync(compressedUint8, { out: new Uint8Array(rawSize) });
}

// Download a single content-addressed chunk.
// - NEVER cancels a live, steadily progressing slow stream (low speed is measured only, never aborted).
// - Only zero-byte stall (stallMs without bytes) or real HTTP/network/integrity errors trigger retry.
// - Re-reading a cached chunk verifies both rawBytes and SHA-256; any mismatch clears & re-downloads.
export async function downloadAndVerifyChunk(chunk, chunkUrl, {
  refresh = false,
  onProgress = null,
  onThroughput = null,
  readPeerProgress = null,
} = {}) {
  if (!refresh) {
    const existing = await readCachedChunk(chunk.key);
    if (existing) {
      const validLen = existing.byteLength === chunk.rawBytes;
      const validHash = validLen && (await sha256Hex(existing)) === chunk.sha256;
      if (validHash) {
        onProgress?.(chunk.wireBytes, chunk.wireBytes);
        return { reused: true, retries: 0, quotaExceeded: false };
      }
      console.warn(`分块缓存校验不符，清理重拉: ${chunk.key}`);
      await deleteCachedChunks([chunk.key]);
    }
  }

  let received = 0;
  let chunks = [];
  let validator = '';
  const startedAt = performance.now();

  function resetPartial() {
    received = 0;
    chunks = [];
    validator = '';
    onProgress?.(0, chunk.wireBytes);
  }

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const { responseMs, stallMs } = getModelTimeouts();
    try {
      const resume = received > 0 && received < chunk.wireBytes && Boolean(validator);
      if (!resume && received) resetPartial();
      const fresh = refresh || attempt > 0;
      const reqUrl = fresh && !resume ? chunkUrl + (chunkUrl.includes('?') ? '&' : '?') + 'retry=' + Date.now() : chunkUrl;
      const headers = resume ? { Range: `bytes=${received}-`, 'If-Range': validator } : undefined;
      const response = await waitForChunkHeaders(
        fetch(reqUrl, { headers, cache: resume ? 'no-store' : fresh ? 'reload' : 'default', signal: controller.signal }),
        `分块 ${chunk.key}`,
        responseMs,
        attempt === 0 ? readPeerProgress : null,
      );
      if (resume && (response.status === 412 || response.status === 416)) {
        resetPartial();
        throw new Error(`分块 ${chunk.key}: 断点已失效`);
      }
      if (!response.ok) {
        const err = new Error(`分块 ${chunk.key}: HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }

      const encoding = response.headers.get('content-encoding')?.toLowerCase() || 'identity';
      const etag = response.headers.get('etag');
      const strongEtag = etag?.startsWith('"') && etag.endsWith('"') ? etag : '';
      if (response.status === 206) {
        const expected = `bytes ${received}-${chunk.wireBytes - 1}/${chunk.wireBytes}`;
        if (!resume || response.headers.get('content-range') !== expected || encoding !== 'identity' ||
            (etag && strongEtag !== validator)) {
          resetPartial();
          throw Object.assign(new Error(`分块 ${chunk.key}: 非预期 HTTP 206`), { reason: 'unexpected_206' });
        }
      } else {
        // A proxy can ignore Range or the entity can change. Consume its
        // whole response from zero, never append it to the saved prefix.
        if (resume) resetPartial();
        validator = encoding === 'identity' && response.headers.get('accept-ranges')?.toLowerCase() === 'bytes'
          ? strongEtag : '';
      }

      function append(value) {
        if (!value?.byteLength) return;
        if (received + value.byteLength > chunk.wireBytes) {
          resetPartial();
          throw Object.assign(new Error(`分块 ${chunk.key}: 传输超过预期长度`), { reason: 'incomplete' });
        }
        chunks.push(value);
        received += value.byteLength;
        onProgress?.(received, chunk.wireBytes);
      }

      if (!response.body?.getReader) {
        append(new Uint8Array(await withTimeout(response.arrayBuffer(), `分块 ${chunk.key}`, stallMs)));
      } else {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await withTimeout(reader.read(), `分块 ${chunk.key}`, stallMs);
            if (done) break;
            append(value);
          }
        } catch (err) {
          controller.abort();
          reader.cancel().catch(() => {});
          throw Object.assign(err, { reason: err.reason || 'stall' });
        } finally {
          try { reader.releaseLock(); } catch {}
        }
      }

      if (received !== chunk.wireBytes) {
        throw Object.assign(
          new Error(`分块 ${chunk.key}: 传输字节数不匹配 (${received}/${chunk.wireBytes})`),
          { reason: 'incomplete' },
        );
      }
      const elapsedMs = Math.max(1, performance.now() - startedAt);
      const bytesPerSec = Math.round(received / (elapsedMs / 1000));
      onThroughput?.(bytesPerSec, elapsedMs);
      recordTiming('chunkTransfer', chunk.key, elapsedMs, { wireBytes: received, bytesPerSec });

      let wireBytes;
      if (chunks.length === 1) {
        wireBytes = chunks[0];
      } else {
        wireBytes = new Uint8Array(received);
        let pos = 0;
        for (const c of chunks) { wireBytes.set(c, pos); pos += c.byteLength; }
      }

      const rawBytes = chunk.gz ? await gunzipBytes(wireBytes, chunk.rawBytes) : wireBytes;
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
      controller.abort();
      const transient = !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
      if (!transient || attempt >= CHUNK_RETRY_BACKOFF_MS.length) throw error;
      console.warn(`分块重试 (${attempt + 1}/${CHUNK_RETRY_BACKOFF_MS.length}):`, error.message);
      await new Promise((r) => setTimeout(r, CHUNK_RETRY_BACKOFF_MS[attempt]));
    }
  }
}

// Reassemble a chunked large asset into the main Cache Storage by streaming ONE chunk at a time,
// verifying each chunk's byte length & SHA-256 on re-read.
// Only deletes chunks whose keys are NOT in keepChunkKeys (preserving shared content-addressed chunks
// until every referencing file has been cached).
export async function reassembleChunkedAsset(entry, targetUrl, { keepChunkKeys = null } = {}) {
  let chunkIndex = 0;
  let assembledBytes = 0;
  let streamErr = null;
  let corruptChunkKey = null;

  const stream = new ReadableStream({
    async pull(controller) {
      try {
        if (chunkIndex >= entry.chunks.length) {
          controller.close();
          return;
        }
        const meta = entry.chunks[chunkIndex++];
        const buf = await readCachedChunk(meta.key);
        const validLen = Boolean(buf && buf.byteLength === meta.rawBytes);
        const validHash = validLen && (await sha256Hex(buf)) === meta.sha256;
        if (!validHash) {
          corruptChunkKey = meta.key;
          await deleteCachedChunks([meta.key]);
          const err = Object.assign(new Error(`重组分块缺失或哈希不符: ${meta.key}`), {
            isUpstreamStreamError: true,
            corruptChunkKey: meta.key,
          });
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
    const outErr = streamErr ?? err;
    if (corruptChunkKey && outErr && typeof outErr === 'object') outErr.corruptChunkKey = corruptChunkKey;
    throw outErr;
  }
  if (streamErr) {
    await deleteCachedAsset(targetUrl);
    throw streamErr;
  }
  if (!wrote || isCacheWriteLimited()) {
    return { quotaExceeded: true, deletedChunkKeys: [] };
  }
  if (assembledBytes !== entry.bytes) {
    await deleteCachedAsset(targetUrl);
    throw Object.assign(new Error(`重组总长度不匹配: ${assembledBytes}/${entry.bytes}`), { isUpstreamStreamError: true });
  }

  const removable = entry.chunks
    .map((c) => c.key)
    .filter((k) => !keepChunkKeys || !keepChunkKeys.has(k));
  const uniqueRemovable = [...new Set(removable)];
  if (uniqueRemovable.length > 0) {
    await deleteCachedChunks(uniqueRemovable);
  }
  return { quotaExceeded: false, deletedChunkKeys: uniqueRemovable };
}

export async function fetchChunkManifest(base = './') {
  if (!globalThis.crypto?.subtle) {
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
