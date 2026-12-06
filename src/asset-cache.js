export const ASSET_CACHE_PREFIX = 'drv-game-assets-';
export const ASSET_CACHE_VERSION = 'v1-9227075';
export const ASSET_CACHE_NAME = `${ASSET_CACHE_PREFIX}${ASSET_CACHE_VERSION}`;
export const CHUNK_CACHE_NAME = `${ASSET_CACHE_PREFIX}chunks-${ASSET_CACHE_VERSION}`;

// Mirror mapping for the four hero original models in production builds.
const MODEL_MIRRORS = Object.freeze({
  'models/狐狸.glb': 'models/fox.glb',
  'models/程野model.glb': 'models/chengye-seated.glb',
  'models/江岸 model.glb': 'models/jiangan-standing.glb',
  'models/红枫树.glb': 'models/an-potato-tree.glb',
});

// Exact manifest of original assets used across all acts (bytes from public/).
const RAW_MANIFEST = Object.freeze([
  { path: 'models/狐狸.glb', label: '狐狸', bytes: 15534792 },
  { path: 'models/程野model.glb', label: '程野', bytes: 8869996 },
  { path: 'models/江岸 model.glb', label: '江岸', bytes: 12572308 },
  { path: 'models/红枫树.glb', label: '红枫树', bytes: 12483100 },
  { path: 'models/龙椅.glb', label: '龙椅', bytes: 54990720 },
  { path: 'models/麻辣烫red.glb', label: '红色麻辣烫', bytes: 2350484 },
  { path: 'models/麻辣烫blue.glb', label: '蓝色麻辣烫', bytes: 2350344 },
  { path: 'models/麻辣烫purple.glb', label: '紫色麻辣烫', bytes: 2349592 },
  { path: 'models/silver-fish.glb', label: '银鱼', bytes: 1004108 },
  { path: 'models/rock_moss_set_02.glb', label: '苔石', bytes: 1464720 },
  { path: 'models/破损老屋.glb', label: '老屋', bytes: 11681760 },
  { path: 'models/工具箱.glb', label: '工具箱', bytes: 1425836 },
  { path: 'models/木船.glb', label: '木船', bytes: 9262164 },
  { path: 'models/chinese moon gate 3d model.glb', label: '拱门', bytes: 10431568 },
  { path: 'models/chinese pavilion 3d model.glb', label: '凉亭', bytes: 11251524 },
  { path: 'models/石墩子.glb', label: '石墩', bytes: 9859228 },
  { path: 'models/绿色按钮.glb', label: '绿色按钮', bytes: 73712 },
  { path: 'models/钢蛋.glb', label: '钢蛋', bytes: 1153448 },
  { path: 'models/chinese_chandelier_4k.gltf', label: '园林吊灯', bytes: 2824 },
  { path: 'models/chinese_chandelier.bin', label: '园林吊灯数据', bytes: 293368 },
  { path: 'models/textures/chinese_chandelier_diff_4k.jpg', label: '吊灯贴图', bytes: 6470691 },
  { path: 'models/textures/chinese_chandelier_nor_gl_4k.jpg', label: '吊灯法线', bytes: 8168730 },
  { path: 'models/textures/chinese_chandelier_arm_4k.jpg', label: '吊灯材质', bytes: 7745563 },
  { path: 'models/imperial-garden/wall-straight.glb', label: '园墙', bytes: 11224 },
  { path: 'models/imperial-garden/wall-corner.glb', label: '墙角', bytes: 28976 },
  { path: 'models/imperial-garden/walkway-bay.glb', label: '长廊', bytes: 74356 },
  { path: 'models/imperial-garden/walkway-corner.glb', label: '廊角', bytes: 73736 },
  { path: 'models/imperial-garden/bench.glb', label: '长凳', bytes: 10772 },
  { path: 'models/imperial-garden/roof-hip.glb', label: '屋顶', bytes: 15144 },
  { path: 'textures/island-reliefs/alert-height.png', label: '浮雕贴图', bytes: 7513 },
  { path: 'textures/island-reliefs/curled-height.png', label: '浮雕贴图', bytes: 5044 },
  { path: 'textures/island-reliefs/seated-height.png', label: '浮雕贴图', bytes: 10718 },
  { path: 'textures/island-reliefs/walking-height.png', label: '浮雕贴图', bytes: 4607 },
  { path: 'textures/winter/conifer-atlas.webp', label: '雪松贴图', bytes: 486392 },
  { path: 'textures/winter/maple-atlas.webp', label: '红枫叶贴图', bytes: 507964 },
  { path: 'textures/winter/snow02-diff.jpg', label: '雪地贴图', bytes: 325497 },
  { path: 'textures/winter/snow02-normal.jpg', label: '雪地法线', bytes: 1081858 },
  { path: 'textures/ez-tree/ash.png', label: '园林树叶', bytes: 181423 },
  { path: 'textures/ez-tree/bark-color.jpg', label: '树皮贴图', bytes: 831490 },
  { path: 'textures/ez-tree/bark-normal.jpg', label: '树皮法线', bytes: 1270807 },
  { path: 'textures/ez-tree/bark-roughness.jpg', label: '树皮粗糙度', bytes: 397062 },
  { path: 'textures/ez-tree/oak.png', label: '园林树叶', bytes: 238115 },
  { path: 'textures/garden-wet/mossy_cobblestone_diff_2k.jpg', label: '苔石贴图', bytes: 4620918 },
  { path: 'textures/garden-wet/mossy_cobblestone_nor_gl_2k.jpg', label: '苔石法线', bytes: 4134638 },
  { path: 'textures/garden-wet/mossy_cobblestone_rough_2k.jpg', label: '苔石粗糙度', bytes: 2441706 },
  { path: 'textures/garden-wet/seaworn_stone_tiles_diff_2k.jpg', label: '岸石贴图', bytes: 2669694 },
  { path: 'textures/garden-wet/seaworn_stone_tiles_nor_gl_2k.jpg', label: '岸石法线', bytes: 3623905 },
  { path: 'textures/garden-wet/seaworn_stone_tiles_rough_2k.jpg', label: '岸石粗糙度', bytes: 1527862 },
  { path: 'textures/garden-wet/slate_floor_diff_4k.jpg', label: '青石桥贴图', bytes: 12459940 },
  { path: 'textures/garden-wet/slate_floor_nor_gl_4k.jpg', label: '青石桥法线', bytes: 14579930 },
  { path: 'textures/garden-wet/slate_floor_rough_4k.jpg', label: '青石桥粗糙度', bytes: 13584422 },
  { path: 'textures/garden-wet/stone_pavers_diff_2k.jpg', label: '石径贴图', bytes: 3202551 },
  { path: 'textures/garden-wet/stone_pavers_nor_gl_2k.jpg', label: '石径法线', bytes: 3401048 },
  { path: 'textures/garden-wet/stone_pavers_rough_2k.jpg', label: '石径粗糙度', bytes: 1709287 },
  { path: 'fonts/story-guange.woff2', label: '信纸字体', bytes: 134272 },
]);

// 严格区分「读不可用」与「写受限」：
// - cacheReadUnavailable: 仅在 Cache Storage 不存在或 caches.open() 失败时置位
// - cacheWriteLimited: 在 cache.put() 抛 QuotaExceededError / 写失败时置位，绝不阻断已写入磁盘项的读取
// - 不再使用全游戏 JS 内存缓存回退，避免弱机常驻 ~253 MB 导致白屏/OOM
let cacheReadUnavailable = false;
let cacheWriteLimited = false;
let lastWriteError = null;
let cachePromise = null;
let chunkCachePromise = null;
let cleanedOldCaches = false;

export function isCacheStorageSupported() {
  try {
    return typeof globalThis.caches?.open === 'function' && typeof globalThis.caches?.delete === 'function';
  } catch {
    return false;
  }
}

export function isCacheReadAvailable() {
  return isCacheStorageSupported() && !cacheReadUnavailable;
}

export function isCacheWriteLimited() {
  return cacheWriteLimited || !isCacheReadAvailable();
}

export function getCacheWriteError() {
  return lastWriteError;
}

export function resetCacheWriteLimit() {
  cacheWriteLimited = false;
  lastWriteError = null;
  if (isCacheStorageSupported()) {
    cacheReadUnavailable = false;
  }
}

export function canonicalAssetUrl(url) {
  const base = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
  try {
    const parsed = new URL(url, base);
    parsed.searchParams.delete('retry');
    return parsed.href;
  } catch {
    return String(url).replace(/([?&])retry=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  }
}

function encodeAssetPath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function getGameAssetManifest({
  base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/',
  isDev = Boolean(typeof import.meta !== 'undefined' && import.meta.env?.DEV),
} = {}) {
  const originBase = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
  return RAW_MANIFEST.map((item) => {
    const resolvedPath = !isDev && MODEL_MIRRORS[item.path] ? MODEL_MIRRORS[item.path] : item.path;
    const relative = base + encodeAssetPath(resolvedPath);
    const url = canonicalAssetUrl(new URL(relative, originBase).href);
    return { path: resolvedPath, url, label: item.label, bytes: item.bytes };
  });
}

async function openDedicatedCache() {
  if (!isCacheStorageSupported() || cacheReadUnavailable) return null;
  if (!cachePromise) {
    cachePromise = globalThis.caches.open(ASSET_CACHE_NAME).catch((error) => {
      console.warn('专用资源缓存打开失败，将改为按场景实时加载', error);
      cacheReadUnavailable = true;
      cacheWriteLimited = true;
      lastWriteError = error;
      cachePromise = null;
      return null;
    });
  }
  const cache = await cachePromise;
  if (cache && !cleanedOldCaches) {
    cleanedOldCaches = true;
    void cleanupObsoleteAssetCaches();
  }
  return cache;
}

async function openChunkCache() {
  if (!isCacheStorageSupported() || cacheReadUnavailable) return null;
  if (!chunkCachePromise) {
    chunkCachePromise = globalThis.caches.open(CHUNK_CACHE_NAME).catch((error) => {
      console.warn('分块缓存打开失败', error);
      cacheReadUnavailable = true;
      cacheWriteLimited = true;
      lastWriteError = error;
      chunkCachePromise = null;
      return null;
    });
  }
  return await chunkCachePromise;
}

function chunkStorageUrl(chunkKey) {
  return canonicalAssetUrl(`/__drv_chunk__/${encodeURIComponent(chunkKey)}`);
}

export async function listCachedChunkKeys() {
  const cache = await openChunkCache();
  if (!cache) return new Set();
  try {
    const reqs = await cache.keys();
    const out = new Set();
    for (const req of reqs) {
      const m = /\/__drv_chunk__\/([^/?#]+)$/.exec(req.url);
      if (m) out.add(decodeURIComponent(m[1]));
    }
    return out;
  } catch {
    return new Set();
  }
}

export async function readCachedChunk(chunkKey) {
  const cache = await openChunkCache();
  if (!cache) return null;
  try {
    const res = await cache.match(chunkStorageUrl(chunkKey));
    if (!res || !res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

export async function writeCachedChunk(chunkKey, bytes) {
  if (cacheWriteLimited || !isCacheReadAvailable()) return false;
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes?.buffer?.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (!(buf instanceof ArrayBuffer)) return false;
  const cache = await openChunkCache();
  if (!cache) return false;
  try {
    const headers = new Headers({ 'content-type': 'application/octet-stream', 'content-length': String(buf.byteLength) });
    await cache.put(chunkStorageUrl(chunkKey), new Response(buf, { status: 200, headers }));
    return true;
  } catch (error) {
    console.warn('写入分块缓存受限，停止继续写入（已写入项仍可读取）', error);
    cacheWriteLimited = true;
    lastWriteError = error;
    return false;
  }
}

export async function deleteCachedChunks(chunkKeys) {
  const cache = await openChunkCache();
  if (!cache) return;
  await Promise.all(chunkKeys.map((k) => cache.delete(chunkStorageUrl(k)).catch(() => false)));
}

export async function cleanupObsoleteAssetCaches() {
  if (!isCacheStorageSupported()) return [];
  try {
    const keys = await globalThis.caches.keys();
    const obsolete = keys.filter((key) => key.startsWith(ASSET_CACHE_PREFIX) && key !== ASSET_CACHE_NAME && key !== CHUNK_CACHE_NAME);
    await Promise.all(obsolete.map((key) => globalThis.caches.delete(key).catch(() => false)));
    return obsolete;
  } catch {
    return [];
  }
}

// 即使 cacheWriteLimited 为 true，仍继续从磁盘专用缓存读取已成功写入的资源
export async function readCachedAsset(url, { asBlob = false } = {}) {
  const key = canonicalAssetUrl(url);
  const cache = await openDedicatedCache();
  if (!cache) return null;
  try {
    const response = await cache.match(key);
    if (!response || !response.ok) return null;
    return asBlob ? await response.blob() : await response.arrayBuffer();
  } catch (error) {
    console.warn('读取专用资源缓存失败', error);
    return null;
  }
}

// 删除单条专用缓存项（用于上游网络断流/截断时的防御性清理，绝不影响其他已缓存资源）
export async function deleteCachedAsset(url) {
  if (!isCacheReadAvailable()) return false;
  const key = canonicalAssetUrl(url);
  const cache = await openDedicatedCache();
  if (!cache) return false;
  try {
    return await cache.delete(key);
  } catch {
    return false;
  }
}

// 流式直写磁盘专用缓存：预下载阶段直接将 ReadableStream 交给 cache.put，避免在 JS 侧分配 55 MB 大缓冲与双拷贝。
// 严格区分上游网络/超时断流与真存储配额错误：上游流失败绝不置位 cacheWriteLimited。
export async function writeCachedStream(url, stream, contentType = '', contentLength = 0, { isUpstreamError } = {}) {
  if (cacheWriteLimited || !isCacheReadAvailable() || !stream) return false;
  const key = canonicalAssetUrl(url);
  const cache = await openDedicatedCache();
  if (!cache) return false;
  try {
    const headers = new Headers();
    if (contentType) headers.set('content-type', contentType);
    if (contentLength > 0 && Number.isFinite(contentLength)) {
      headers.set('content-length', String(Math.round(contentLength)));
    }
    await cache.put(key, new Response(stream, { status: 200, headers }));
    return true;
  } catch (error) {
    if (isUpstreamError?.() || error?.isUpstreamStreamError) {
      await cache.delete(key).catch(() => {});
      throw error;
    }
    console.warn('写入专用资源缓存受限，停止继续写入（已写入项仍可读取）', error);
    cacheWriteLimited = true;
    lastWriteError = error;
    return false;
  }
}

// 写入磁盘专用缓存；遇 QuotaExceededError 或写失败时标记写受限，绝不将整套游戏资产常驻 JS 内存
export async function writeCachedAsset(url, data, contentType = '') {
  if (cacheWriteLimited || !isCacheReadAvailable()) return false;
  const key = canonicalAssetUrl(url);
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  if (!(bytes instanceof ArrayBuffer)) return false;

  const cache = await openDedicatedCache();
  if (!cache) return false;
  try {
    const headers = new Headers();
    if (contentType) headers.set('content-type', contentType);
    headers.set('content-length', String(bytes.byteLength));
    // new Response(ArrayBuffer) 不会 detach 调用方持有的 bytes，无需 bytes.slice(0) 二次拷贝
    await cache.put(key, new Response(bytes, { status: 200, headers }));
    return true;
  } catch (error) {
    console.warn('写入专用资源缓存受限，停止继续写入（已写入项仍可读取）', error);
    cacheWriteLimited = true;
    lastWriteError = error;
    return false;
  }
}

export async function inspectCacheStatus(manifest = getGameAssetManifest()) {
  const supported = isCacheStorageSupported();
  const cachedSet = new Set();
  const cache = await openDedicatedCache();
  if (cache) {
    try {
      const requests = await cache.keys();
      const existing = new Set(requests.map((req) => canonicalAssetUrl(req.url)));
      for (const item of manifest) {
        if (existing.has(item.url)) cachedSet.add(item.url);
      }
    } catch (error) {
      console.warn('检查专用资源缓存目录失败', error);
      cacheReadUnavailable = true;
    }
  }
  let cachedBytes = 0;
  let totalBytes = 0;
  for (const item of manifest) {
    totalBytes += item.bytes;
    if (cachedSet.has(item.url)) cachedBytes += item.bytes;
  }
  return {
    supported,
    readAvailable: isCacheReadAvailable(),
    writeLimited: isCacheWriteLimited(),
    cachedSet,
    cachedCount: cachedSet.size,
    totalCount: manifest.length,
    cachedBytes,
    totalBytes,
    complete: manifest.length > 0 && cachedSet.size === manifest.length,
  };
}

// Clear ONLY this game's dedicated downloaded asset cache. Never touches save data (localStorage) or unrelated caches.
export async function clearGameAssetCache() {
  cachePromise = null;
  chunkCachePromise = null;
  cleanedOldCaches = false;
  cacheReadUnavailable = false;
  cacheWriteLimited = false;
  lastWriteError = null;
  const deleted = [];
  if (!isCacheStorageSupported()) {
    return { cleared: true, supported: false, deleted };
  }
  try {
    const keys = await globalThis.caches.keys();
    for (const key of keys) {
      if (!key.startsWith(ASSET_CACHE_PREFIX)) continue;
      const ok = await globalThis.caches.delete(key).catch(() => false);
      if (ok) deleted.push(key);
    }
    return { cleared: true, supported: true, deleted };
  } catch (error) {
    console.warn('清理游戏资源缓存失败（已忽略，不阻塞游戏结束）', error);
    return { cleared: false, supported: true, deleted };
  }
}
