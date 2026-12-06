import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAsset, fetchGltf, setModelTimeouts } from '../src/art/source-gltf.js';
import {
  ASSET_CACHE_NAME,
  clearGameAssetCache,
  getGameAssetManifest,
  inspectCacheStatus,
  readCachedAsset,
  writeCachedAsset,
} from '../src/asset-cache.js';

function createFakeCacheStorage() {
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
          store.set(key, response.clone());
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

test('unsupported Cache Storage degrades gracefully without throwing', async () => {
  const prevCaches = globalThis.caches;
  globalThis.caches = undefined;
  try {
    await clearGameAssetCache();
    const ok = await writeCachedAsset('/models/fallback.glb', Uint8Array.of(1, 2, 3).buffer, 'model/gltf-binary');
    assert.equal(ok, true);
    const hit = new Uint8Array(await readCachedAsset('/models/fallback.glb'));
    assert.deepEqual([...hit], [1, 2, 3]);
    const cleared = await clearGameAssetCache();
    assert.equal(cleared.cleared, true);
    assert.equal(await readCachedAsset('/models/fallback.glb'), null);
  } finally {
    globalThis.caches = prevCaches;
  }
});
