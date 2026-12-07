import { LoadingManager, Texture, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { deleteCachedAsset, isCacheWriteLimited, readCachedAsset, writeCachedAsset, writeCachedStream } from '../asset-cache.js';
import { recordTiming } from '../perf-timing.js';

// Keep the original first draw for GPU warm-up. Afterward Three can skip
// rigid meshes outside each camera's view (main, reflection, or shadow).
export function cullRigidMeshesAfterFirstDraw(root) {
  root.traverse((mesh) => {
    const bounds = mesh.geometry?.boundingSphere;
    if (!mesh.isMesh || mesh.frustumCulled || mesh.isSkinnedMesh || mesh.isInstancedMesh
        || mesh.morphTargetInfluences?.length || !bounds
        || ![bounds.radius, bounds.center.x, bounds.center.y, bounds.center.z].every(Number.isFinite)) return;
    const onAfterRender = mesh.onAfterRender;
    mesh.onAfterRender = function (...args) {
      onAfterRender.apply(this, args);
      this.frustumCulled = true;
      this.onAfterRender = onAfterRender;
    };
  });
}

export const originalModels = Object.freeze({
  chengye: { mirror: 'chengye-seated.glb', original: '程野model.glb', label: '程野' },
  jiangan: { mirror: 'jiangan-standing.glb', original: '江岸 model.glb', label: '江岸' },
  fox: { mirror: 'fox.glb', original: '狐狸.glb', label: '狐狸' },
  potatoTree: { mirror: 'an-potato-tree.glb', original: '红枫树.glb', label: '土豆树' },
});

const pending = new Map();
let sceneAssetsCacheOnly = false;

// The web entry point enables this only after the opening download gate.
export function requireCachedSceneAssets() {
  sceneAssetsCacheOnly = true;
}

class SceneCacheMissError extends Error {
  constructor(label) {
    super(`${label}: 已下载的本地资源不可用`);
  }
}
const timeoutConfig = {
  responseMs: 45000,
  stallMs: 30000,
};

export function setModelTimeouts({ responseMs, stallMs } = {}) {
  if (Number.isFinite(responseMs) && responseMs > 0) timeoutConfig.responseMs = responseMs;
  if (Number.isFinite(stallMs) && stallMs > 0) timeoutConfig.stallMs = stallMs;
}

export function getModelTimeouts() {
  return { ...timeoutConfig };
}

export function withTimeout(promise, label = '资源', ms = timeoutConfig.responseMs) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: 加载超时`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Network deadlines measure lack of progress, not the total transfer time.
async function readResponse(response, label, controller, onProgress = null, expectedBytes = 0) {
  const body = response.body;
  const length = Number(response.headers.get('content-length'));
  const encoding = response.headers.get('content-encoding');
  const headerLength = (!encoding || encoding === 'identity') &&
    length > 0 && length <= 128 * 1024 * 1024 && Number.isInteger(length) ? length : 0;
  const targetLength = expectedBytes > 0 ? expectedBytes : headerLength;

  let resultBuffer;
  if (!body?.getReader) {
    resultBuffer = await withTimeout(response.arrayBuffer(), label, timeoutConfig.stallMs)
      .catch(error => { controller.abort(); throw error; });
    onProgress?.(resultBuffer.byteLength, Math.max(targetLength, resultBuffer.byteLength));
  } else {
    const reader = body.getReader();
    let size = 0;
    const chunks = [];
    let buffer = targetLength ? new Uint8Array(targetLength) : null;
    try {
      while (true) {
        const { done, value } = await withTimeout(reader.read(), label, timeoutConfig.stallMs);
        if (done) break;
        if (!value?.byteLength) continue;
        if (buffer && size + value.byteLength <= buffer.byteLength) {
          buffer.set(value, size);
        } else {
          if (buffer) chunks.push(buffer.subarray(0, size));
          buffer = null;
          chunks.push(value);
        }
        size += value.byteLength;
        onProgress?.(size, Math.max(targetLength, size));
      }
    } catch (error) {
      controller.abort();
      reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (buffer) resultBuffer = size === buffer.byteLength ? buffer.buffer : buffer.buffer.slice(0, size);
    else if (chunks.length === 1 && chunks[0].byteLength === chunks[0].buffer.byteLength) resultBuffer = chunks[0].buffer;
    else {
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      resultBuffer = bytes.buffer;
    }
  }

  if (expectedBytes > 0 && resultBuffer.byteLength !== expectedBytes) {
    const incomplete = new Error(`${label}: 解压后字节数不匹配 (${resultBuffer.byteLength}/${expectedBytes})`);
    incomplete.isUpstreamStreamError = true;
    throw incomplete;
  }
  if (headerLength > 0 && resultBuffer.byteLength !== headerLength) {
    const incomplete = new Error(`${label}: 传输不完整 (${resultBuffer.byteLength}/${headerLength})`);
    incomplete.isUpstreamStreamError = true;
    throw incomplete;
  }
  return resultBuffer;
}

// 流式预下载直写缓存：保持无字节超时检测、原始预期字节长度校验与真实进度，不在 JS 堆中累积大 ArrayBuffer。
// 上游网络超时/断流/截断会清理残片并抛出供重试，绝不误判为本地存储损坏。
async function streamResponseToCache(url, response, label, controller, onProgress, expectedBytes = 0) {
  const contentType = response.headers.get('content-type') || '';
  const length = Number(response.headers.get('content-length'));
  const encoding = response.headers.get('content-encoding');
  const headerLength = (!encoding || encoding === 'identity') &&
    length > 0 && Number.isInteger(length) ? length : 0;
  const targetLength = expectedBytes > 0 ? expectedBytes : headerLength;
  const reader = response.body.getReader();
  let received = 0;
  let streamError = null;

  const passThrough = new ReadableStream({
    async pull(streamController) {
      try {
        const { done, value } = await withTimeout(reader.read(), label, timeoutConfig.stallMs);
        if (done) {
          streamController.close();
          reader.releaseLock();
          return;
        }
        if (value?.byteLength) {
          received += value.byteLength;
          onProgress?.(received, Math.max(targetLength, received));
          streamController.enqueue(value);
        }
      } catch (error) {
        if (error && typeof error === 'object') error.isUpstreamStreamError = true;
        streamError = error;
        controller.abort();
        reader.cancel().catch(() => {});
        try { reader.releaseLock(); } catch {}
        streamController.error(error);
      }
    },
    cancel() {
      controller.abort();
      reader.cancel().catch(() => {});
      try { reader.releaseLock(); } catch {}
    },
  });

  let wrote = false;
  try {
    wrote = await writeCachedStream(url, passThrough, contentType, targetLength, {
      isUpstreamError: () => Boolean(streamError),
    });
  } catch (error) {
    await deleteCachedAsset(url);
    throw streamError ?? error;
  }
  if (streamError) {
    await deleteCachedAsset(url);
    throw streamError;
  }
  if (wrote && expectedBytes > 0 && received !== expectedBytes) {
    await deleteCachedAsset(url);
    const incomplete = new Error(`${label}: 解压后字节数不匹配 (${received}/${expectedBytes})`);
    incomplete.isUpstreamStreamError = true;
    throw incomplete;
  }
  if (wrote && headerLength > 0 && received < headerLength) {
    await deleteCachedAsset(url);
    const incomplete = new Error(`${label}: 传输不完整 (${received}/${headerLength})`);
    incomplete.isUpstreamStreamError = true;
    throw incomplete;
  }
  if (!wrote) {
    controller.abort();
  }
  return null;
}

const RETRY_BACKOFF_MS = [300, 800, 1800, 3500];
// 弱机内存保护：限制同一时刻进入内存分片续传的大文件并发数，避免多个全量缓冲叠加导致 OOM
let activeResumableBuffers = 0;
const MAX_RESUMABLE_BUFFERS = 1;

function parseContentRange(header) {
  if (!header) return null;
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = Number(m[3]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(total)) return null;
  if (start < 0 || end < start || end >= total || total <= 0) return null;
  return { start, end, total, span: end - start + 1 };
}

function getEncoding(headers) {
  return (headers.get('content-encoding') || 'identity').trim().toLowerCase() || 'identity';
}

function getStrongValidator(headers) {
  const etag = headers.get('etag')?.trim();
  if (etag && !etag.startsWith('W/')) return { type: 'etag', value: etag };
  const lastMod = headers.get('last-modified')?.trim();
  if (lastMod) return { type: 'last-modified', value: lastMod };
  return null;
}

// 弱网断流后的严格 HTTP Range 字节级续传：
// - 仅在首包为 identity 编码且具备强校验标记（强 ETag 或 Last-Modified）时发送 Range + If-Range
// - 严格校验 206 的 start === offset、end < total、total 一致、encoding === identity、校验标记一致、实际字节不超界
// - 任一校验失配立即丢弃已收分片并抛出，绝不向缓存写入拼错的数据
async function fetchResumableAsset(url, label, {
  refresh = false,
  onProgress = null,
  storeInCache = true,
  discardBody = false,
  asBlob = false,
  expectedBytes = 0,
  requestIdentityFromZero = false,
} = {}) {
  const chunks = [];
  let offset = 0;
  let totalLength = expectedBytes > 0 ? expectedBytes : 0;
  let contentType = '';
  let validator = null;
  let sawWeakEtag = false;
  let baseEncoding = 'identity';
  let acceptsRange = true;
  let wantIdentityFromZero = requestIdentityFromZero;

  function resetBuffer() {
    chunks.length = 0;
    offset = 0;
    totalLength = expectedBytes > 0 ? expectedBytes : 0;
    validator = null;
    sawWeakEtag = false;
    baseEncoding = 'identity';
  }

  activeResumableBuffers++;
  try {
    for (let retry = 0; ; retry++) {
      const controller = new AbortController();
      try {
        const canResume = offset > 0 && acceptsRange && baseEncoding === 'identity' && Boolean(validator);
        if (offset > 0 && !canResume) {
          if (acceptsRange && (baseEncoding !== 'identity' || sawWeakEtag)) {
            wantIdentityFromZero = true;
          }
          resetBuffer();
        }
        const sendZeroRange = !canResume && wantIdentityFromZero && acceptsRange;
        const sentRange = canResume || sendZeroRange;
        const fresh = (refresh || retry > 0) && offset === 0 && !sendZeroRange;
        const requestUrl = fresh ? url + (url.includes('?') ? '&' : '?') + 'retry=' + Date.now() : url;
        const headers = {};
        if (canResume) {
          headers.Range = `bytes=${offset}-`;
          headers['If-Range'] = validator.value;
        } else if (sendZeroRange) {
          headers.Range = 'bytes=0-';
        }
        const response = await withTimeout(
          fetch(requestUrl, { cache: fresh ? 'reload' : 'default', headers, signal: controller.signal }),
          label,
        );
        if (!response.ok) {
          const error = new Error(`${label}: HTTP ${response.status}`);
          error.status = response.status;
          throw error;
        }

        // 未发 Range 时收到 206 一律拒绝并按可恢复网络异常重试，绝不写缓存
        if (!sentRange && response.status === 206) {
          resetBuffer();
          throw Object.assign(new Error(`${label}: 未请求 Range 却收到非预期 HTTP 206`), { isUpstreamStreamError: true });
        }

        const respEncoding = getEncoding(response.headers);
        const respValidator = getStrongValidator(response.headers);
        const respAcceptRanges = (response.headers.get('accept-ranges') || '').trim().toLowerCase();
        if (respAcceptRanges === 'none') acceptsRange = false;

        let expectedPartSpan = 0;

        if (sentRange && response.status === 206) {
          const range = parseContentRange(response.headers.get('content-range'));
          const respClHeader = response.headers.get('content-length');
          const respCl = respClHeader !== null ? Number(respClHeader) : null;
          const expectedStart = canResume ? offset : 0;
          const validatorMismatch = Boolean(
            canResume && (
              (validator.type === 'etag' && response.headers.get('etag')?.trim() !== validator.value) ||
              (validator.type === 'last-modified' && response.headers.get('last-modified')?.trim() && response.headers.get('last-modified')?.trim() !== validator.value)
            )
          );
          const rangeMismatch = (
            !range ||
            range.start !== expectedStart ||
            (totalLength > 0 && range.total !== totalLength) ||
            (expectedBytes > 0 && range.total !== expectedBytes) ||
            respEncoding !== 'identity' ||
            validatorMismatch ||
            (respCl !== null && (!Number.isInteger(respCl) || respCl !== range.span))
          );
          if (rangeMismatch) {
            resetBuffer();
            wantIdentityFromZero = false;
            const mismatchErr = new Error(`${label}: Range 206 校验失配，丢弃分片重下`);
            mismatchErr.isUpstreamStreamError = true;
            throw mismatchErr;
          }
          if (!canResume) {
            contentType = response.headers.get('content-type') || '';
            baseEncoding = respEncoding;
            validator = respValidator;
          }
          totalLength = range.total;
          expectedPartSpan = range.span;
        } else {
          if (offset > 0) resetBuffer();
          contentType = response.headers.get('content-type') || '';
          baseEncoding = respEncoding;
          validator = respValidator;
          sawWeakEtag = Boolean(response.headers.get('etag')?.trim().startsWith('W/'));
          const cl = Number(response.headers.get('content-length'));
          if (respEncoding === 'identity' && cl > 0 && Number.isInteger(cl)) {
            if (expectedBytes > 0 && cl !== expectedBytes) {
              resetBuffer();
              throw Object.assign(new Error(`${label}: Content-Length 与预期长度不匹配 (${cl}/${expectedBytes})`), { isUpstreamStreamError: true });
            }
            totalLength = cl;
            expectedPartSpan = cl;
          } else if (expectedBytes > 0) {
            totalLength = expectedBytes;
            expectedPartSpan = expectedBytes;
          }
        }

        let partReceived = 0;
        if (!response.body?.getReader) {
          const buf = new Uint8Array(await withTimeout(response.arrayBuffer(), label, timeoutConfig.stallMs));
          partReceived = buf.byteLength;
          if (expectedPartSpan > 0 && partReceived > expectedPartSpan) {
            resetBuffer();
            throw Object.assign(new Error(`${label}: 响应字节超出声明范围`), { isUpstreamStreamError: true });
          }
          chunks.push(buf);
          offset += buf.byteLength;
          onProgress?.(offset, Math.max(totalLength, offset));
        } else {
          const reader = response.body.getReader();
          try {
            while (true) {
              const { done, value } = await withTimeout(reader.read(), label, timeoutConfig.stallMs);
              if (done) break;
              if (!value?.byteLength) continue;
              partReceived += value.byteLength;
              if (expectedPartSpan > 0 && partReceived > expectedPartSpan) {
                resetBuffer();
                throw Object.assign(new Error(`${label}: 响应字节超出声明范围`), { isUpstreamStreamError: true });
              }
              chunks.push(value);
              offset += value.byteLength;
              onProgress?.(offset, Math.max(totalLength, offset));
            }
          } catch (err) {
            controller.abort();
            reader.cancel().catch(() => {});
            throw err;
          } finally {
            try { reader.releaseLock(); } catch {}
          }
        }

        if (expectedPartSpan > 0 && partReceived !== expectedPartSpan) {
          const incomplete = new Error(`${label}: 分片传输不完整 (${partReceived}/${expectedPartSpan})`);
          incomplete.isUpstreamStreamError = true;
          throw incomplete;
        }
        if (expectedBytes > 0 && offset !== expectedBytes) {
          resetBuffer();
          const incomplete = new Error(`${label}: 解压后字节数不匹配 (${offset}/${expectedBytes})`);
          incomplete.isUpstreamStreamError = true;
          throw incomplete;
        }
        if (totalLength > 0 && offset !== totalLength) {
          resetBuffer();
          const incomplete = new Error(`${label}: 总长度校验不匹配 (${offset}/${totalLength})`);
          incomplete.isUpstreamStreamError = true;
          throw incomplete;
        }
        break;
      } catch (error) {
        controller.abort();
        const transient = !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
        if (!transient || retry >= RETRY_BACKOFF_MS.length) {
          resetBuffer();
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, RETRY_BACKOFF_MS[retry]));
      }
    }

    const merged = new Uint8Array(offset);
    let pos = 0;
    for (const chunk of chunks) { merged.set(chunk, pos); pos += chunk.byteLength; }
    chunks.length = 0;
    const buffer = merged.buffer;
    if (storeInCache) {
      await writeCachedAsset(url, buffer, contentType);
    }
    if (discardBody) return null;
    return asBlob ? new Blob([buffer], { type: contentType }) : buffer;
  } finally {
    activeResumableBuffers = Math.max(0, activeResumableBuffers - 1);
  }
}

export async function fetchAsset(url, label, {
  refresh = false,
  asBlob = false,
  onProgress = null,
  storeInCache = true,
  discardBody = false,
  resumable = false,
  expectedBytes = 0,
} = {}) {
  // An in-game Retry retries local decoding/initialization, not the download.
  if (sceneAssetsCacheOnly || (!refresh && !discardBody)) {
    const tCache = performance.now();
    const cached = await readCachedAsset(url, { asBlob });
    if (cached) {
      recordTiming('cacheRead', label, performance.now() - tCache);
      const size = asBlob ? cached.size : cached.byteLength;
      onProgress?.(size, size);
      return discardBody ? null : cached;
    }
  }
  if (sceneAssetsCacheOnly) throw new SceneCacheMissError(label);

  if (resumable) {
    return fetchResumableAsset(url, label, { refresh, onProgress, storeInCache, discardBody, asBlob, expectedBytes });
  }

  // 首轮走零拷贝流式直写（低内存快路径，保留 Pages 动态 gzip）；
  // 若首轮发生弱网断流/超时：内存续传槽空闲时切入严格 HTTP Range 续传，否则继续零拷贝流式重下
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    let sawWeakOrCompressed = false;
    try {
      const fresh = refresh || attempt > 0;
      const requestUrl = fresh ? url + (url.includes('?') ? '&' : '?') + 'retry=' + Date.now() : url;
      const response = await withTimeout(
        fetch(requestUrl, { cache: fresh ? 'reload' : 'default', signal: controller.signal }), label,
      );
      if (!response.ok) {
        const error = new Error(`${label}: HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      // 默认路径未发 Range，收到 206 一律拒绝并按可恢复网络异常重试，绝不误算成功或写缓存
      if (response.status === 206) {
        throw Object.assign(new Error(`${label}: 未请求 Range 却收到非预期 HTTP 206`), { isUpstreamStreamError: true });
      }
      const respEnc = getEncoding(response.headers);
      const respEtag = response.headers.get('etag')?.trim() || '';
      sawWeakOrCompressed = respEnc !== 'identity' || respEtag.startsWith('W/');

      if (discardBody && storeInCache && response.body?.getReader && !isCacheWriteLimited()) {
        return await streamResponseToCache(url, response, label, controller, onProgress, expectedBytes);
      }
      const contentType = response.headers.get('content-type') || '';
      const buffer = await readResponse(response, label, controller, onProgress, expectedBytes);
      if (storeInCache) {
        await writeCachedAsset(url, buffer, contentType);
      }
      if (discardBody) return null;
      return asBlob ? new Blob([buffer], { type: contentType }) : buffer;
    } catch (error) {
      controller.abort();
      const transient = !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
      if (!transient || attempt >= RETRY_BACKOFF_MS.length) throw error;
      await new Promise(resolve => setTimeout(resolve, RETRY_BACKOFF_MS[attempt]));
      if (activeResumableBuffers < MAX_RESUMABLE_BUFFERS) {
        return fetchResumableAsset(url, label, {
          refresh: true,
          onProgress,
          storeInCache,
          discardBody,
          asBlob,
          expectedBytes,
          requestIdentityFromZero: sawWeakOrCompressed,
        });
      }
    }
  }
}

export async function fetchExternalGltf(url, label, { refresh = false } = {}) {
  const data = await fetchAsset(url, label, { refresh });
  const json = JSON.parse(new TextDecoder().decode(data));
  const base = new URL(url, document.baseURI);
  const references = [...new Set([...(json.buffers ?? []), ...(json.images ?? [])]
    .map(item => item.uri).filter(uri => uri && !uri.startsWith('data:')))];
  const assets = await Promise.all(references.map(async uri => {
    const full = new URL(uri, base).href;
    const blob = await fetchAsset(full, `${label}（${uri}）`, { refresh, asBlob: true });
    return [full, blob];
  }));
  const objects = new Map(assets.map(([href, blob]) => [href, URL.createObjectURL(blob)]));
  const manager = new LoadingManager();
  manager.setURLModifier(path => {
    if (/^(data|blob):/i.test(path)) return path;
    const object = objects.get(new URL(path, base).href);
    if (object) return object;
    if (sceneAssetsCacheOnly) throw new SceneCacheMissError(label);
    return path;
  });
  try {
    return await new GLTFLoader(manager).parseAsync(data, new URL('.', base).href);
  } finally {
    for (const object of objects.values()) URL.revokeObjectURL(object);
  }
}

export async function fetchTexture(url, label, { refresh = false } = {}) {
  if (globalThis.location?.protocol === 'file:') {
    return new TextureLoader().loadAsync(url);
  }
  const blob = await fetchAsset(url, label, { refresh, asBlob: true });
  const reference = URL.createObjectURL(blob);
  try {
    // Use the same Three.js ImageLoader and texture settings as before.
    return await new TextureLoader().loadAsync(reference);
  } finally {
    URL.revokeObjectURL(reference);
  }
}

function download(name, refresh = false) {
  const encoded = name.split('/').map(encodeURIComponent).join('/');
  const url = (import.meta.env?.BASE_URL ?? '/') + 'models/' + encoded;
  if (refresh || !pending.has(name)) {
    const request = fetchAsset(url, name, { refresh });
    request.catch(() => {
      if (pending.get(name) === request) pending.delete(name);
    });
    pending.set(name, request);
  }
  return pending.get(name);
}

export function preloadModel(asset) {
  const name = import.meta.env?.DEV || !asset.mirror ? asset.original : asset.mirror;
  download(name).catch(() => {});
}

export async function fetchGltf(asset, { refresh = false, loader = new GLTFLoader() } = {}) {
  const names = import.meta.env?.DEV || !asset.mirror ? [asset.original] : [asset.mirror, asset.original];
  let lastError;
  for (const name of names) {
    const request = download(name, refresh);
    try {
      const data = await request;
      const tDecode = performance.now();
      const parsed = await loader.parseAsync(data, loader.resourcePath);
      recordTiming('glbDecode', name, performance.now() - tDecode);
      return parsed;
    } catch (error) {
      console.warn(`加载${asset.label}失败（${name}）`, error);
      lastError = error;
    } finally {
      if (pending.get(name) === request) pending.delete(name);
    }
  }
  throw lastError ?? new Error(`加载${asset.label}失败`);
}

export function loadOriginalModel(asset, onLoad, loader = new GLTFLoader(), onError = null) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(retry) {
    const current = ++generation;
    state.error = null;
    state.ready = false;
    try {
      const model = await fetchGltf(asset, { refresh: retry, loader });
      if (generation !== current) return;
      state.error = null;
      onLoad(model);
      state.ready = true;
    } catch (error) {
      if (generation !== current) return;
      console.error(`初始化${asset.label}失败`, error);
      state.error = error;
      onError?.(error);
    }
  }

  start(false);
  return state;
}

export function createAsyncLoad(runner, { label = '资源', onError = null } = {}) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(isRetry) {
    const current = ++generation;
    state.error = null;
    state.ready = false;
    try {
      await runner({
        isRetry,
        isCancelled: () => generation !== current,
      });
      if (generation !== current) return;
      state.error = null;
      state.ready = true;
    } catch (error) {
      if (generation !== current) return;
      console.warn(`加载${label}失败`, error);
      state.error = error;
      onError?.(error);
    }
  }

  start(false);
  return state;
}

export function loadTrackedTexture(url, label, configure = null) {
  const texture = new Texture();
  configure?.(texture);
  const load = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const loaded = await fetchTexture(url, label, { refresh: isRetry });
    if (isCancelled()) {
      loaded.dispose();
      return;
    }
    texture.image = loaded.image;
    configure?.(texture);
    texture.needsUpdate = true;
    loaded.dispose();
  }, { label });
  return { texture, load };
}

export function collectSceneTextures(root) {
  const textures = new Set();
  const collect = (value) => {
    if (value?.isTexture && value.image && !value.isRenderTargetTexture) textures.add(value);
  };
  root?.traverse?.((object) => {
    if (Array.isArray(object.userData?.extraTextures)) {
      for (const tex of object.userData.extraTextures) collect(tex);
    }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const property of Object.values(material)) collect(property);
      for (const uniform of Object.values(material.uniforms ?? {})) collect(uniform?.value);
    }
  });
  return [...textures];
}

export function prepareModels(hud, models) {
  const list = typeof models === 'function' ? models() : models;
  const waiting = list.filter(({ load }) => !load.ready);
  const failed = waiting.filter(({ load }) => load.error);
  if (failed.length) {
    console.warn('资源加载失败:', failed.map(({ label, load }) => `${label}: ${load.error?.message || load.error}`));
  }
  const missingLocal = failed.some(({ load }) => load.error instanceof SceneCacheMissError);
  const status = missingLocal
    ? '本地资源不可用。请先重试；若仍失败，刷新网页并在开局下载页补齐。'
    : '加载失败，请重试。';
  hud?.setSceneLoading(
    !waiting.length ? null : failed.length ? status : '加载中…',
    failed.length ? () => failed.forEach(({ load }) => load.retry()) : null,
  );
  return !waiting.length;
}

export function createRenderGate({ hud, scene, renderer, camera, models, extraReady, extraGpuTasks = [] }) {
  let done = false;
  let textures = null;
  let textureIndex = 0;
  let compiled = false;
  let gpuError = null;
  let wasContextLost = false;
  let gateStart = null;
  let gpuStart = null;

  function retryGpu() {
    gpuError = null;
    textures = null;
    textureIndex = 0;
    compiled = false;
    gpuStart = null;
    for (const task of extraGpuTasks) task?.retry?.();
  }

  function prepareRender() {
    if (done) return true;
    if (gateStart === null) gateStart = performance.now();
    const modelsReady = prepareModels(hud, models);
    if (!modelsReady) return false;
    if (extraReady && !extraReady()) {
      hud?.setSceneLoading('加载中…', null);
      return false;
    }
    const contextLost = Boolean(renderer?.getContext?.()?.isContextLost?.());
    if (contextLost) {
      wasContextLost = true;
      textures = null;
      textureIndex = 0;
      compiled = false;
      hud?.setSceneLoading('加载中…', retryGpu);
      return false;
    }
    if (wasContextLost) {
      wasContextLost = false;
      retryGpu();
    }
    if (gpuError) {
      hud?.setSceneLoading('加载失败，请重试。', retryGpu);
      return false;
    }
    if (gpuStart === null) gpuStart = performance.now();
    for (const task of extraGpuTasks) {
      if (!task) continue;
      if (task.getError?.()) {
        console.warn('附加画面准备失败:', task.label, task.getError());
        hud?.setSceneLoading('加载失败，请重试。', retryGpu);
        return false;
      }
      if (!task.prepare?.()) {
        if (task.getError?.()) {
          console.warn('附加画面准备失败:', task.label, task.getError());
          hud?.setSceneLoading('加载失败，请重试。', retryGpu);
        } else {
          hud?.setSceneLoading('加载中…', null);
        }
        return false;
      }
    }
    if (!textures) {
      scene?.updateMatrixWorld(true);
      textures = renderer ? collectSceneTextures(scene) : [];
    }
    if (renderer && textureIndex < textures.length) {
      hud?.setSceneLoading('加载中…', null);
      const start = performance.now();
      while (textureIndex < textures.length) {
        try {
          renderer.initTexture(textures[textureIndex]);
        } catch (error) {
          console.error('画面贴图准备失败', error);
          gpuError = error;
          hud?.setSceneLoading('加载失败，请重试。', retryGpu);
          return false;
        }
        textureIndex++;
        if (performance.now() - start >= 12) return false;
      }
    }
    if (!compiled) {
      scene?.updateMatrixWorld(true);
      camera?.updateMatrixWorld?.(true);
      if (renderer && scene && camera) {
        const tCompile = performance.now();
        try {
          renderer.compile(scene, camera);
        } catch (error) {
          console.error('画面着色器准备失败', error);
          gpuError = error;
          hud?.setSceneLoading('加载失败，请重试。', retryGpu);
          return false;
        }
        recordTiming('shaderCompile', scene?.name || 'scene', performance.now() - tCompile);
      }
      compiled = true;
        // 交给 ActManager 在全黑幕下绘制首帧，再淡入。
      return false;
    }
    const now = performance.now();
    if (gpuStart !== null) recordTiming('gpuPrep', scene?.name || 'scene', now - gpuStart);
    if (gateStart !== null) recordTiming('renderGate', scene?.name || 'scene', now - gateStart);
    textures = null;
    done = true;
    hud?.setSceneLoading(null);
    return true;
  }

  prepareRender.invalidateGpu = () => {
    done = false;
    wasContextLost = false;
    gateStart = null;
    retryGpu();
  };
  return prepareRender;
}
