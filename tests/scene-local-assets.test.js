import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAsset, loadOriginalModel, prepareModels, requireCachedSceneAssets } from '../src/art/source-gltf.js';

test('in-game retry reuses predownloaded bytes and a missing resource never fetches', async (t) => {
  const resource = new URL('http://localhost/models/fixture.glb');
  const bytes = Uint8Array.of(1, 2, 3);
  let cached = false;
  let requests = 0;
  const cache = {
    async match(key) { return cached && String(key) === resource.href ? new Response(bytes) : undefined; },
    async put(key) { assert.equal(String(key), resource.href); cached = true; },
  };
  t.mock.method(globalThis, 'fetch', async () => { requests++; return new Response(bytes); });
  globalThis.document = { baseURI: 'http://localhost/' };
  globalThis.caches = { open: async () => cache, delete: async () => false, keys: async () => [] };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.caches;
  });

  // Before the gate, network fetch and caching are still permitted.
  await fetchAsset(resource.href, '模型');
  assert.equal(requests, 1);
  assert.equal(cached, true);
  requireCachedSceneAssets();

  let decoderAttempts = 0;
  const loader = {
    async parseAsync(data) {
      assert.deepEqual(new Uint8Array(data), bytes);
      if (++decoderAttempts === 1) throw new Error('temporary decoder failure');
      return { scene: 'decoded' };
    },
  };
  let failed, recovered;
  const failure = new Promise(resolve => { failed = resolve; });
  const success = new Promise(resolve => { recovered = resolve; });
  const load = loadOriginalModel({ original: 'fixture.glb', label: '模型' }, recovered, loader, failed);
  await failure;
  assert.equal(load.ready, false);
  await load.retry();
  assert.deepEqual(await success, { scene: 'decoded' });
  assert.equal(load.ready, true);
  assert.equal(decoderAttempts, 2);
  assert.equal(requests, 1);

  cached = false; // Simulate eviction after the download gate completed.
  await load.retry();
  assert.equal(load.ready, false);
  const hud = {
    setSceneLoading(status, retry) {
      assert.match(status, /本地资源不可用.*开局下载页补齐/);
      assert.equal(typeof retry, 'function');
    },
  };
  assert.equal(prepareModels(hud, [{ label: '模型', load }]), false);
  await assert.rejects(fetchAsset(resource.href, '模型'), /本地资源不可用/);
  await assert.rejects(fetchAsset(resource.href, '模型', { refresh: true, asBlob: true }), /本地资源不可用/);
  assert.equal(requests, 1);
});
