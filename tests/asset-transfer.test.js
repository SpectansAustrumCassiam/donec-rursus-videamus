import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

function createFakeCacheStorage({ failPutPredicate = null, beforePut = null } = {}) {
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
          if (beforePut) await beforePut(key);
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

test('download gate halts full pre-download on QuotaExceededError, refuses on-demand entry, preserves cached items, and resumes on retry', async (t) => {
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  let blockQuota = true;
  const fake = createFakeCacheStorage({
    failPutPredicate: (key) => blockQuota && key.endsWith('/item-2.glb'),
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
      useChunkedDownload: false,
    });
    await new Promise((r) => setTimeout(r, 10));
    els['download-start'].click();
    await new Promise((r) => setTimeout(r, 40));

    // 在第 2 项触发 QuotaExceededError 后立即停止，不再继续拉取第 3、4 项，也不提供按场景兜底放行
    assert.equal(fetchedUrls.length, 2);
    assert.equal(els['download-retry'].hidden, false);
    assert.equal(entered, false);
    assert.match(els['download-detail'].textContent, /系统浏览器|存储空间/);
    assert.match(els['download-note'].textContent, /已保留/);
    // 第 1 项已落盘且仍可读出
    assert.deepEqual([...new Uint8Array(await readCachedAsset('http://localhost/item-1.glb'))], [1, 2, 3, 4]);
    assert.equal(await readCachedAsset('http://localhost/item-2.glb'), null);

    // 清理空间后点击重试：只补齐未落盘项，不重下 item-1，全部核验落盘后才放行
    blockQuota = false;
    els['download-retry'].click();
    const result = await gatePromise;
    assert.equal(entered, true);
    assert.equal(result.count, 4);
    assert.equal(fetchedUrls.filter((u) => u.includes('item-1.glb')).length, 1);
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

test('unsupported Cache Storage refuses on-demand entry and prompts user to open in system browser', async () => {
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
    assert.equal(els['download-retry'].hidden, false);
    assert.equal(entered, false);
    assert.match(els['download-status'].textContent, /不支持离线资源缓存/);
    assert.match(els['download-note'].textContent, /系统浏览器/);

    // 切到支持 Cache Storage 的环境并重检，不抛出异常
    void gatePromise;
    const cleared = await clearGameAssetCache();
    assert.equal(cleared.cleared, true);
  } finally {
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('download continues while a verified file is assembled, but stays gated until both are on disk', async (t) => {
  const saved = { caches: globalThis.caches, document: globalThis.document, location: globalThis.location };
  const { els, document } = createFakeGateDom();
  let releaseFirst, startedAssembly, fetchedSecond;
  const firstMayFinish = new Promise(r => { releaseFirst = r; });
  const firstAssembly = new Promise(r => { startedAssembly = r; });
  const secondFetch = new Promise(r => { fetchedSecond = r; });
  const fake = createFakeCacheStorage({
    beforePut: async key => {
      if (key === 'http://localhost/first.glb') {
        startedAssembly();
        await firstMayFinish;
      }
    },
  });
  Object.assign(globalThis, { caches: fake, document, location: { protocol: 'https:', href: 'http://localhost/' } });
  const manifest = ['first', 'second'].map(id => ({
    path: id+'.glb', url: 'http://localhost/'+id+'.glb', label: id, bytes: 4,
  }));
  const payloads = [Uint8Array.of(1, 2, 3, 4), Uint8Array.of(5, 6, 7, 8)];
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const override = { files: Object.fromEntries(manifest.map(({path}, i) => [path, {
    path, bytes: 4, contentType: 'model/gltf-binary', sha256: sha256(payloads[i]),
    chunks: [{ key: 'piece'+i, path: 'piece'+i, rawBytes: 4, wireBytes: 4, sha256: sha256(payloads[i]), gz: false }],
  }])) };
  const seen = [];
  let entered = false;
  let gate;
  try {
    await clearGameAssetCache();
    setModelTimeouts({ responseMs: 1000, stallMs: 1000 });
    t.mock.method(globalThis, 'fetch', async url => {
      const name = new URL(url).pathname;
      seen.push(name);
      if (name === '/piece0') return new Response(payloads[0]);
      if (name === '/piece1') { fetchedSecond(); return new Response(payloads[1]); }
      throw new Error('Unexpected request '+url);
    });
    gate = runDownloadGate({ onReady: () => { entered = true; }, concurrency: 1,
      manifest, useChunkedDownload: true, chunkManifestOverride: override });
    for (let i=0; i<10; i++) await new Promise(r => setImmediate(r));
    els['download-start'].click();
    await withTestDeadline(firstAssembly);
    await withTestDeadline(secondFetch);
    assert.equal(entered, false);
    assert.equal(await readCachedAsset(manifest[0].url), null);
    releaseFirst();
    await withTestDeadline(gate);
    assert.equal(entered, true);
    assert.deepEqual(seen, ['/piece0', '/piece1']);
    for (let i=0; i<2; i++) {
      assert.deepEqual(new Uint8Array(await readCachedAsset(manifest[i].url)), payloads[i]);
    }
  } finally {
    releaseFirst();
    if (gate) await withTestDeadline(gate).catch(() => {});
    await clearGameAssetCache();
    Object.assign(globalThis, saved);
  }
});

async function withTestDeadline(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for download pipeline')), 1500);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
