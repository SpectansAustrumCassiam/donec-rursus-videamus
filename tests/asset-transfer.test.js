import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAsset, fetchGltf, setModelTimeouts } from '../src/art/source-gltf.js';
import {
  ASSET_CACHE_NAME,
  clearGameAssetCache,
  getGameAssetManifest,
  inspectCacheStatus,
  isCacheReadAvailable,
  isCacheWriteLimited,
  readCachedAsset,
  resetCacheWriteLimit,
  writeCachedAsset,
} from '../src/asset-cache.js';
import { runDownloadGate } from '../src/download-gate.js';

function createFakeCacheStorage({ failPutPredicate = null } = {}) {
  const buckets = new Map();
  return {
    buckets,
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async match(key) {
          const entry = store.get(key);
          return entry ? entry.clone() : undefined;
        },
        async put(key, response) {
          if (failPutPredicate?.(key, store)) {
            const err = new Error('Quota exceeded');
            err.name = 'QuotaExceededError';
            throw err;
          }
          const body = await response.arrayBuffer();
          store.set(key, new Response(body, { status: response.status, headers: response.headers }));
        },
        async delete(key) {
          return store.delete(key);
        },
        async keys() {
          return [...store.keys()].map((url) => ({ url }));
        },
      };
    },
    async keys() {
      return [...buckets.keys()];
    },
    async delete(name) {
      return buckets.delete(name);
    },
  };
}

function createFakeGateDom() {
  const makeEl = (id, hidden = false) => {
    const listeners = new Map();
    return {
      id,
      hidden,
      textContent: '',
      style: {},
      setAttribute() {},
      addEventListener(type, fn) { listeners.set(type, fn); },
      click() { listeners.get('click')?.(); },
    };
  };
  const els = {
    'download-gate': makeEl('download-gate', true),
    'download-start': makeEl('download-start', false),
    'download-retry': makeEl('download-retry', true),
    'download-continue': makeEl('download-continue', true),
    'download-progress-wrap': makeEl('download-progress-wrap', true),
    'download-progress-bar': makeEl('download-progress-bar', false),
    'download-status': makeEl('download-status', false),
    'download-detail': makeEl('download-detail', false),
    'download-note': makeEl('download-note', true),
  };
  return {
    els,
    document: {
      baseURI: 'http://localhost/',
      getElementById(id) { return els[id] ?? null; },
    },
  };
}

test('asset transfer keeps accepting data when total time exceeds stall deadline', async (t) => {
  await clearGameAssetCache();
  setModelTimeouts({ responseMs: 120, stallMs: 35 });
  const chunks = [1, 2, 3, 4, 5];
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) {
      chunks.forEach((value, i) => setTimeout(() => {
        controller.enqueue(Uint8Array.of(value));
        if (i === chunks.length - 1) controller.close();
      }, (i + 1) * 14));
    },
  })));
  const result = await fetchAsset('/progress', '测试贴图', { asBlob: true, storeInCache: false });
  assert.deepEqual([...new Uint8Array(await result.arrayBuffer())], chunks);
});

test('temporary 503 retries once with fresh URL, permanent 404 does not', async (t) => {
  await clearGameAssetCache();
  setModelTimeouts({ responseMs: 500, stallMs: 500 });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    if (url === '/missing') return new Response(null, { status: 404 });
    if (url === '/asset') return new Response(null, { status: 503 });
    return new Response('ready');
  });
  assert.equal(new TextDecoder().decode(await fetchAsset('/asset', 'model', { storeInCache: false })), 'ready');
  await assert.rejects(fetchAsset('/missing', 'model', { storeInCache: false }), /404/);
  assert.equal(requests.length, 3);
  assert.match(requests[1], /^\/asset\?retry=/);
});

test('dedicated cache hits without re-fetching, supports same-version resume, and ending cleanup preserves unrelated caches', async (t) => {
  const prevCaches = globalThis.caches;
  const fake = createFakeCacheStorage();
  fake.buckets.set('unrelated-app-cache', new Map([['http://localhost/other', new Response('keep')]]));
  globalThis.caches = fake;
  try {
    await clearGameAssetCache();
    let fetches = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      fetches++;
      return new Response(Uint8Array.of(9, 8, 7, 6), { headers: { 'content-type': 'application/octet-stream' } });
    });
    const first = new Uint8Array(await fetchAsset('/models/test.glb', '测试模型'));
    const second = new Uint8Array(await fetchAsset('/models/test.glb', '测试模型'));
    assert.deepEqual([...first], [9, 8, 7, 6]);
    assert.deepEqual([...second], [9, 8, 7, 6]);
    assert.equal(fetches, 1);
    assert.equal(fake.buckets.has(ASSET_CACHE_NAME), true);

    const miniManifest = [{ path: 'models/test.glb', url: 'http://localhost/models/test.glb', label: '测试模型', bytes: 4 }];
    const statusBeforeClear = await inspectCacheStatus(miniManifest);
    assert.equal(statusBeforeClear.complete, true);
    assert.equal(statusBeforeClear.cachedCount, 1);

    const cleared = await clearGameAssetCache();
    assert.equal(cleared.cleared, true);
    assert.equal(fake.buckets.has(ASSET_CACHE_NAME), false);
    assert.equal(fake.buckets.has('unrelated-app-cache'), true);
    assert.equal(await readCachedAsset('/models/test.glb'), null);

    const statusAfterClear = await inspectCacheStatus(miniManifest);
    assert.equal(statusAfterClear.complete, false);
    assert.equal(statusAfterClear.cachedCount, 0);
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('QuotaExceededError on second write preserves reading first on-disk item and does not accumulate JS memory', async () => {
  const prevCaches = globalThis.caches;
  const fake = createFakeCacheStorage({
    failPutPredicate: (key) => key.endsWith('/b') || key.endsWith('/c'),
  });
  globalThis.caches = fake;
  try {
    await clearGameAssetCache();
    const okA = await writeCachedAsset('/a', Uint8Array.of(11, 22, 33).buffer, 'application/octet-stream');
    assert.equal(okA, true);
    const okB = await writeCachedAsset('/b', Uint8Array.of(44, 55, 66).buffer, 'application/octet-stream');
    assert.equal(okB, false);

    // 写受限不能阻断已落盘第一项的读取
    assert.equal(isCacheReadAvailable(), true);
    assert.equal(isCacheWriteLimited(), true);
    const firstOnDisk = fake.buckets.get(ASSET_CACHE_NAME)?.has('http://localhost/a');
    assert.equal(firstOnDisk, true);
    const readA = await readCachedAsset('/a');
    assert.ok(readA, '第一项已落盘，QuotaExceededError 后仍必须能读出');
    assert.deepEqual([...new Uint8Array(readA)], [11, 22, 33]);

    // 失败项不进入全量 JS 内存回退
    assert.equal(await readCachedAsset('/b'), null);
    assert.equal(await writeCachedAsset('/c', Uint8Array.of(77, 88).buffer), false);
    assert.equal(await readCachedAsset('/c'), null);

    // 重置写限制后可恢复写入
    resetCacheWriteLimit();
    assert.equal(isCacheWriteLimited(), false);
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('download gate halts full pre-download on QuotaExceededError and offers on-demand continue + retry', async (t) => {
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const fake = createFakeCacheStorage({
    failPutPredicate: (key) => key.endsWith('/item-2.glb'),
  });
  const { els, document: fakeDoc } = createFakeGateDom();
  globalThis.caches = fake;
  globalThis.document = fakeDoc;
  globalThis.location = { protocol: 'https:', href: 'http://localhost/' };
  try {
    await clearGameAssetCache();
    const fetchedUrls = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
      fetchedUrls.push(String(url));
      return new Response(Uint8Array.of(1, 2, 3, 4), { status: 200 });
    });
    const miniManifest = [
      { path: 'item-1.glb', url: 'http://localhost/item-1.glb', label: '资产1', bytes: 4 },
      { path: 'item-2.glb', url: 'http://localhost/item-2.glb', label: '资产2', bytes: 4 },
      { path: 'item-3.glb', url: 'http://localhost/item-3.glb', label: '资产3', bytes: 4 },
      { path: 'item-4.glb', url: 'http://localhost/item-4.glb', label: '资产4', bytes: 4 },
    ];
    let entered = false;
    const gatePromise = runDownloadGate({
      onReady: () => { entered = true; },
      concurrency: 1,
      manifest: miniManifest,
    });
    await new Promise((r) => setTimeout(r, 10));
    els['download-start'].click();
    await new Promise((r) => setTimeout(r, 40));

    // 在第 2 项触发 QuotaExceededError 后立即停止，不再继续拉取第 3、4 项
    assert.equal(fetchedUrls.length, 2);
    assert.equal(els['download-continue'].hidden, false);
    assert.equal(els['download-retry'].hidden, false);
    assert.equal(entered, false);
    // 第 1 项已落盘且仍可读出
    assert.deepEqual([...new Uint8Array(await readCachedAsset('http://localhost/item-1.glb'))], [1, 2, 3, 4]);
    assert.equal(await readCachedAsset('http://localhost/item-2.glb'), null);

    // 点击「按场景加载继续玩」正常进入游戏
    els['download-continue'].click();
    const result = await gatePromise;
    assert.equal(entered, true);
    assert.equal(result.onDemandFallback, true);
    assert.equal(result.cachedCount, 1);
  } finally {
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('manifest contains all 55 original assets and never requests .glb.gz', async (t) => {
  const manifest = getGameAssetManifest({ base: '/', isDev: false });
  assert.equal(manifest.length, 55);
  assert.equal(manifest.some((item) => item.path.endsWith('.glb.gz')), false);
  assert.equal(manifest.some((item) => item.path === 'models/龙椅.glb'), true);
  assert.equal(manifest.some((item) => item.path === 'models/chinese_chandelier.bin'), true);

  await clearGameAssetCache();
  setModelTimeouts({ responseMs: 500, stallMs: 500 });
  const requested = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requested.push(String(url));
    return new Response(Uint8Array.of(1, 2, 3, 4), { status: 200 });
  });
  const fakeLoader = { resourcePath: '', async parseAsync(buf) { return { scene: { byteLength: buf.byteLength } }; } };
  await fetchGltf({ original: '龙椅.glb', label: '龙椅' }, { loader: fakeLoader });
  assert.equal(requested.length, 1);
  assert.equal(requested[0].includes('.glb.gz'), false);
  assert.match(requested[0], /%E9%BE%99%E6%A4%85\.glb$/);
});

test('unsupported Cache Storage offers on-demand continue without JS memory accumulation or throwing', async () => {
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const { els, document: fakeDoc } = createFakeGateDom();
  globalThis.caches = undefined;
  globalThis.document = fakeDoc;
  globalThis.location = { protocol: 'https:', href: 'http://localhost/' };
  try {
    await clearGameAssetCache();
    assert.equal(await writeCachedAsset('/models/fallback.glb', Uint8Array.of(1, 2, 3).buffer), false);
    assert.equal(await readCachedAsset('/models/fallback.glb'), null);

    let entered = false;
    const gatePromise = runDownloadGate({
      onReady: () => { entered = true; },
      manifest: [{ path: 'a.glb', url: 'http://localhost/a.glb', label: 'A', bytes: 4 }],
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(els['download-start'].hidden, true);
    assert.equal(els['download-continue'].hidden, false);
    assert.equal(els['download-retry'].hidden, false);
    els['download-continue'].click();
    const res = await gatePromise;
    assert.equal(entered, true);
    assert.equal(res.onDemandFallback, true);

    const cleared = await clearGameAssetCache();
    assert.equal(cleared.cleared, true);
  } finally {
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});
