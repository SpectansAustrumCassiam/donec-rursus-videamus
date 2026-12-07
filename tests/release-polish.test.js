import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createResolutionBudget } from '../src/render/resolution.js';
import { createRenderGate, fetchAsset, prepareModels, setModelTimeouts } from '../src/art/source-gltf.js';
import { ActManager } from '../src/act-manager.js';
import { getPerfReport, resetPerfReport } from '../src/perf-timing.js';
import { runDownloadGate } from '../src/download-gate.js';
import { CHUNK_CACHE_NAME, clearGameAssetCache, isCacheWriteLimited, listCachedChunkKeys, readCachedAsset, resetCacheWriteLimit, writeCachedAsset } from '../src/asset-cache.js';
import { ensureLetterFont } from '../src/art/letter-font.js';
import { downloadAndVerifyChunk, fetchChunkManifest, sha256Hex } from '../src/chunked-download.js';
import { gzipSync } from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const SPOILER_WORDS = ['龙椅', '狐狸', '程野', '银鱼', '土豆', '老屋', '园林', '空水', '工具箱', '雪景', '江岸', '暴雨'];

test('iPhone landscape resolution stays crisp (1266x585 to 1688x780, never drops to 480p)', () => {
  const applied = [];
  const budget = createResolutionBudget({
    handheld: true,
    apply(width, height, ratio) {
      applied.push({ width, height, ratio, bw: Math.round(width * ratio), bh: Math.round(height * ratio) });
    },
  });

  // iPhone 13/14/15 landscape: 844x390 @ DPR 3
  budget.resize(844, 390, 3);
  const initial = budget.getState();
  assert.equal(initial.ratio, 2.0, 'handheld should start at 2.0x on DPR=3');
  assert.equal(initial.drawingWidth, 1688);
  assert.equal(initial.drawingHeight, 780);
  assert.equal(initial.floorRatio, 1.5, 'floor should be 1.5x on DPR=3');

  // 30ms frames (~33 FPS) must NOT trigger downscale on mobile
  for (let i = 0; i < 120; i++) budget.sample(30);
  const at33fps = budget.getState();
  assert.equal(at33fps.ratio, 2.0, '30ms frame time must hold 2.0x instead of ratcheting down');
  assert.equal(at33fps.drawingHeight, 780);

  // Even under sustained 60ms frames, never drop below 1.5x (1266x585, >3x pixels vs old 717x332)
  for (let i = 0; i < 600; i++) budget.sample(60);
  const floored = budget.getState();
  assert.equal(floored.ratio, 1.5);
  assert.equal(floored.drawingWidth, 1266);
  assert.equal(floored.drawingHeight, 585);
  assert.ok(floored.drawingWidth * floored.drawingHeight >= 740_000);
});

test('prepareModels and createRenderGate show only spoiler-free "加载中…" / generic retry text', () => {
  const messages = [];
  const hud = {
    setSceneLoading(msg, retry) {
      messages.push({ msg, hasRetry: typeof retry === 'function' });
    },
  };

  // Pending model load
  const pendingLoad = { ready: false, error: null, retry() {} };
  assert.equal(prepareModels(hud, [{ label: '龙椅', load: pendingLoad }]), false);
  assert.equal(messages.at(-1).msg, '加载中…');

  // Failed model load
  const failedLoad = { ready: false, error: new Error('503 银鱼.glb'), retry() {} };
  assert.equal(prepareModels(hud, [{ label: '银鱼', load: failedLoad }]), false);
  assert.equal(messages.at(-1).msg, '加载失败，请重试。');
  assert.equal(messages.at(-1).hasRetry, true);

  // createRenderGate compile failure -> generic failure + retry, no model/scene names
  const readyLoad = { ready: true, error: null, retry() {} };
  const fakeRenderer = {
    initTexture() {},
    compile() {
      throw new Error('shader compile failed on 龙椅');
    },
    getContext() { return { isContextLost: () => false }; },
  };
  const fakeScene = { traverse() {}, updateMatrixWorld() {} };
  const gate = createRenderGate({
    hud,
    scene: fakeScene,
    renderer: fakeRenderer,
    camera: {},
    models: [{ label: '狐狸', load: readyLoad }],
  });

  // Compile throws on first pass -> immediately blocks with generic failure + retry
  assert.equal(gate(), false);
  assert.equal(messages.at(-1).msg, '加载失败，请重试。');
  assert.equal(messages.at(-1).hasRetry, true);

  for (const { msg } of messages) {
    if (!msg) continue;
    for (const word of SPOILER_WORDS) {
      assert.ok(!msg.includes(word), `user-facing loading message leaked "${word}": ${msg}`);
    }
  }
});

test('download gate shows exact "加载中…" with separate progress bar percentage and LPT largest-first order', async () => {
  const indexHtml = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('下载游戏资源'), 'index.html must keep pre-game download button');
  assert.ok(
    indexHtml.includes('资源下载完成后进入游戏，游戏结束后会自动清除本次下载的资源'),
    'index.html must keep exact auto-cleanup notice',
  );
  assert.ok(!indexHtml.includes('按场景加载继续玩'), 'index.html must remove on-demand fallback button');
  assert.ok(!indexHtml.includes('download-continue'), 'index.html must remove download-continue element');
  assert.ok(indexHtml.includes('id="download-progress-percent"'), 'percentage must be separate element on progress bar');

  const mainJs = await fs.readFile(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!mainJs.includes('fastStart'), 'main.js must remove ?fastStart bypass');

  const downloadGate = await fs.readFile(path.join(ROOT, 'src/download-gate.js'), 'utf8');
  assert.ok(!downloadGate.includes('当前：'), 'must not display current downloading item name');
  assert.ok(!downloadGate.includes('加载中… ${'), 'must not append percentage to 加载中…');

  // Behavioral check: exact "加载中…", separate percent, and LPT largest-first order
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevCaches = globalThis.caches;

  const stored = new Map();
  try {
    globalThis.caches = {
      async open() {
        return {
          async keys() { return [...stored.keys()].map(url => ({ url })); },
          async match(k) {
            const buf = stored.get(typeof k === 'string' ? k : k.url);
            return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
          },
          async put(k, res) {
            stored.set(typeof k === 'string' ? k : k.url, new Uint8Array(await res.arrayBuffer()));
          },
          async delete(k) { return stored.delete(typeof k === 'string' ? k : k.url); },
        };
      },
      async keys() { return []; },
      async delete() { stored.clear(); return true; },
    };
    function makeEl(id) {
      const listeners = new Map();
      return {
        id, hidden: false, textContent: '', style: {},
        setAttribute() {},
        addEventListener(type, fn) { listeners.set(type, fn); },
        click() { listeners.get('click')?.(); },
      };
    }
    const els = new Map([
      'download-gate', 'download-start', 'download-retry',
      'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
      'download-status', 'download-detail', 'download-note',
    ].map(id => [id, makeEl(id)]));
    globalThis.document = { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null };
    globalThis.location = { href: 'http://localhost/', protocol: 'http:' };

    await clearGameAssetCache();
    resetCacheWriteLimit();

    const startedOrder = [];
    const runningStatuses = new Set();
    const seenPercents = new Set();
    const miniManifest = [
      { path: 'models/small.glb', url: 'http://localhost/models/small.glb', label: '小', bytes: 1000 },
      { path: 'models/huge.glb', url: 'http://localhost/models/huge.glb', label: '大', bytes: 50000 },
      { path: 'models/mid.glb', url: 'http://localhost/models/mid.glb', label: '中', bytes: 10000 },
    ];

    const gatePromise = runDownloadGate({
      manifest: miniManifest,
      concurrency: 1,
      onReady() {},
      async fetcher(url, _label, opts) {
        assert.equal(opts.discardBody, true, 'pre-download should use discardBody zero-copy path');
        startedOrder.push(url);
        runningStatuses.add(els.get('download-status').textContent);
        const item = miniManifest.find(m => m.url === url);
        opts.onProgress?.(item.bytes / 2, item.bytes);
        runningStatuses.add(els.get('download-status').textContent);
        seenPercents.add(els.get('download-progress-percent').textContent);
        opts.onProgress?.(item.bytes, item.bytes);
        seenPercents.add(els.get('download-progress-percent').textContent);
        stored.set(url, new Uint8Array([1]));
        return null;
      },
    });
    await new Promise(r => setTimeout(r, 10));
    els.get('download-start').click();
    await gatePromise;

    assert.deepEqual(startedOrder, [
      'http://localhost/models/huge.glb',
      'http://localhost/models/mid.glb',
      'http://localhost/models/small.glb',
    ], 'must schedule downloads largest-first (LPT)');
    assert.deepEqual([...runningStatuses], ['加载中…'], 'running status must be exact "加载中…" without percentage');
    assert.ok([...seenPercents].some((value) => parseInt(value, 10) > 0 && parseInt(value, 10) < 99),
      'the separate progress element must update while downloads run');
    assert.ok(seenPercents.has('99%') && !seenPercents.has('100%'),
      'network transfer alone must not report 100% before the asset is cached');
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
    globalThis.caches = prevCaches;
  }

  for (const rel of ['src/acts/kongshui.js', 'src/art/garden-exit.js', 'src/art/an-ruin-throne.js', 'src/main.js']) {
    const code = await fs.readFile(path.join(ROOT, rel), 'utf8');
    const calls = [...code.matchAll(/setSceneLoading\(\s*(['"`])([^'"`]+)\1/g)].map(m => m[2]);
    for (const text of calls) {
      assert.ok(
        text === '加载中…' || text === '加载失败，请重试。' ||
          (rel === 'src/main.js' && text === '画面未能恢复。可重试并从已保存的进度继续。'),
        `${rel} has non-unified setSceneLoading text: "${text}"`,
      );
    }
  }
});

test('ActManager completes transition cleanly under slow frames while enforcing prepareRender and recording timing', () => {
  resetPerfReport();
  let gateReady = false;
  const hud = {
    darkness: 0,
    interaction: null,
    reset() {},
    setInteraction() {},
    render() {},
  };
  const player = {
    enabled: false,
    camera: { getWorldDirection() {} },
    position: { x: 0, y: 0, z: 0 },
    clearInput() {},
    updateCamera() {},
    update() {},
  };
  const cupJourney = { enter() {} };
  const makeAct = () => ({
    scene: { updateMatrixWorld() {} },
    interactions: [],
    enter() {},
    canMove: () => true,
    constrain() {},
    update() {},
    dispose() {},
    prepareRender: () => gateReady,
  });

  const manager = new ActManager({ a: makeAct, b: makeAct }, { hud, player, cupJourney });
  manager.enter('a');
  manager.goTo('b');

  manager.update(0.06, true, 4.0);
  assert.equal(manager.currentId, 'b');
  assert.equal(manager.phase, 'in');

  manager.update(0.06, true, 4.0);
  assert.equal(manager.phase, 'in');
  assert.equal(manager.opacity, 1);

  gateReady = true;
  manager.update(0.06, true, 4.0);
  assert.equal(manager.canRenderScene, true);
  assert.equal(manager.opacity, 1, 'first complete draw stays behind the curtain');
  manager.update(0.06, true, 4.0);
  assert.equal(manager.phase, 'idle');
  assert.equal(manager.opacity, 0);

  const report = getPerfReport();
  assert.ok(report.recent.some(e => e.stage === 'transition' && e.label === 'act:b'));
});

test('original reflection resolution & MSAA are preserved while lossless arch-wall culling and boxStep stay active', async () => {
  const kongshuiWater = await fs.readFile(path.join(ROOT, 'src/art/kongshui-water.js'), 'utf8');
  assert.ok(kongshuiWater.includes('new T.WebGLRenderTarget(1024, 1024,'), 'kongshui reflection must stay 1024x1024');
  assert.ok(!kongshuiWater.includes('reflFrame'), 'kongshui must not skip alternating reflection frames');

  const gardenWater = await fs.readFile(path.join(ROOT, 'src/art/garden-water.js'), 'utf8');
  assert.ok(gardenWater.includes('maxSide: flow ? 1024 : 1344'), 'garden reflection maxSide must stay 1024/1344');
  assert.ok(gardenWater.includes('samples: 2'), 'garden reflection MSAA must stay 2');
  assert.ok(gardenWater.includes('Math.abs(eye.x - GARDEN_EXIT_X) < 12 ? 5 : 0.5'), 'garden arch preserves ±5m overlap while wall skips redundant mirror');

  const gardenExit = await fs.readFile(path.join(ROOT, 'src/art/garden-exit.js'), 'utf8');
  assert.ok(gardenExit.includes('const boxStep = Math.min(Math.max(frameSeconds, delta), 1.5);'));
  assert.ok(gardenExit.includes("recordTiming('sequence', 'garden-toolbox-bridge'"));

  const islandAct = await fs.readFile(path.join(ROOT, 'src/acts/island.js'), 'utf8');
  assert.ok(islandAct.includes('const wakeStep = Math.min(Math.max(frameSeconds, delta), 0.5);'));
});

test('streaming cache write isolates upstream stall/timeout from storage quota and retries cleanly', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const stored = new Map();
  globalThis.document = { baseURI: 'http://localhost/' };
  globalThis.location = { href: 'http://localhost/', protocol: 'http:' };
  globalThis.caches = {
    async open() {
      return {
        async keys() { return [...stored.keys()].map(url => ({ url })); },
        async match(key) {
          const k = typeof key === 'string' ? key : key.url;
          const buf = stored.get(k);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, response) {
          const k = typeof key === 'string' ? key : key.url;
          const ab = await response.arrayBuffer();
          stored.set(k, new Uint8Array(ab));
        },
        async delete(key) {
          const k = typeof key === 'string' ? key : key.url;
          return stored.delete(k);
        },
      };
    },
    async keys() { return []; },
    async delete() { return true; },
  };

  await clearGameAssetCache();
  resetCacheWriteLimit();
  setModelTimeouts({ responseMs: 1000, stallMs: 30 });

  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    if (attempts === 1) {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0x99]));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': '3' },
      });
    }
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([0x41, 0x42, 0x43]));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '3' },
    });
  };

  try {
    const url = 'http://localhost/models/stall-test.glb';
    await fetchAsset(url, '断流测试', { discardBody: true, storeInCache: true });
    assert.equal(attempts, 2, 'must retry once after upstream stall');
    assert.equal(isCacheWriteLimited(), false, 'upstream stall must NOT poison storageLimited');
    const cached = await readCachedAsset(url);
    assert.ok(cached instanceof ArrayBuffer, 'retry must write complete bytes to cache');
    assert.equal(cached.byteLength, 3, 'cachedBytes must be 3');
    assert.deepEqual([...new Uint8Array(cached)], [0x41, 0x42, 0x43]);

    let truncAttempts = 0;
    globalThis.fetch = async () => {
      truncAttempts++;
      const payload = truncAttempts === 1 ? new Uint8Array([1, 2]) : new Uint8Array([1, 2, 3, 4, 5]);
      const stream = new ReadableStream({
        start(c) { c.enqueue(payload); c.close(); },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': '5' },
      });
    };
    const url2 = 'http://localhost/models/trunc-test.glb';
    await fetchAsset(url2, '截断测试', { discardBody: true, storeInCache: true });
    assert.equal(truncAttempts, 2, 'must retry after truncated stream');
    assert.equal(isCacheWriteLimited(), false, 'truncated stream must NOT poison storageLimited');
    const cached2 = await readCachedAsset(url2);
    assert.equal(cached2.byteLength, 5);
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('runDownloadGate downloads priority first-act assets first and fires onWarmStart without premature release', async () => {
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevCaches = globalThis.caches;

  const stored = new Map();
  try {
    globalThis.caches = {
      async open() {
        return {
          async keys() { return [...stored.keys()].map(url => ({ url })); },
          async match(k) {
            const buf = stored.get(typeof k === 'string' ? k : k.url);
            return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
          },
          async put(k, res) {
            stored.set(typeof k === 'string' ? k : k.url, new Uint8Array(await res.arrayBuffer()));
          },
          async delete(k) { return stored.delete(typeof k === 'string' ? k : k.url); },
        };
      },
      async keys() { return []; },
      async delete() { stored.clear(); return true; },
    };
    function makeEl(id) {
      const listeners = new Map();
      return {
        id, hidden: false, textContent: '', style: {},
        setAttribute() {},
        addEventListener(type, fn) { listeners.set(type, fn); },
        click() { listeners.get('click')?.(); },
      };
    }
    const els = new Map([
      'download-gate', 'download-start', 'download-retry',
      'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
      'download-status', 'download-detail', 'download-note',
    ].map(id => [id, makeEl(id)]));
    globalThis.document = { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null };
    globalThis.location = { href: 'http://localhost/', protocol: 'http:' };

    await clearGameAssetCache();
    resetCacheWriteLimit();

    const events = [];
    const manifest = [
      { path: 'models/dragon.glb', url: 'http://localhost/models/dragon.glb', label: '大', bytes: 50000 },
      { path: 'models/fox.glb', url: 'http://localhost/models/fox.glb', label: '首幕1', bytes: 15000 },
      { path: 'models/rock.glb', url: 'http://localhost/models/rock.glb', label: '首幕2', bytes: 1500 },
    ];

    const p = runDownloadGate({
      manifest,
      concurrency: 1,
      priorityPaths: ['models/fox.glb', 'models/rock.glb'],
      onWarmStart() { events.push('warmStart'); },
      onReady() { events.push('ready'); },
      async fetcher(url) {
        events.push(`fetch:${url.split('/').pop()}`);
        stored.set(url, new Uint8Array([1]));
        return null;
      },
    });
    await new Promise(r => setTimeout(r, 10));
    els.get('download-start').click();
    await p;

    assert.deepEqual(events, [
      'fetch:fox.glb',
      'fetch:rock.glb',
      'warmStart',
      'fetch:dragon.glb',
      'ready',
    ]);
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
    globalThis.caches = prevCaches;
  }
});

test('Story Guange letter font loads from dedicated cache under repo subpath with zero network fetch when offline', async () => {
  const css = await fs.readFile(path.join(ROOT, 'src/art/island-letter.css'), 'utf8');
  assert.ok(!css.includes('/fonts/story-guange.woff2'), 'CSS must not hardcode root-path /fonts/story-guange.woff2');

  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevFontFace = globalThis.FontFace;

  const stored = new Map();
  const addedFaces = [];
  let fetchCalls = 0;
  const repoOrigin = 'http://localhost/donec-rursus-videamus/';

  try {
    globalThis.document = {
      baseURI: repoOrigin,
      fonts: { add(face) { addedFaces.push(face); } },
    };
    globalThis.location = { href: repoOrigin, protocol: 'http:' };
    globalThis.FontFace = class FakeFontFace {
      constructor(family, source, descriptors) {
        this.family = family;
        this.source = source;
        this.descriptors = descriptors;
        this.loaded = false;
      }
      async load() {
        this.loaded = true;
        return this;
      }
    };
    globalThis.caches = {
      async open() {
        return {
          async keys() { return [...stored.keys()].map(url => ({ url })); },
          async match(key) {
            const k = typeof key === 'string' ? key : key.url;
            const buf = stored.get(k);
            return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
          },
          async put(key, response) {
            const k = typeof key === 'string' ? key : key.url;
            stored.set(k, new Uint8Array(await response.arrayBuffer()));
          },
          async delete(key) { return stored.delete(typeof key === 'string' ? key : key.url); },
        };
      },
      async keys() { return []; },
      async delete() { return true; },
    };
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('offline: must not fetch when font is already cached');
    };

    await clearGameAssetCache();
    resetCacheWriteLimit();
    const sampleFont = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]).buffer;
    await writeCachedAsset(repoOrigin + 'fonts/story-guange.woff2', sampleFont, 'font/woff2');

    const ok = await ensureLetterFont({ base: './', force: true });
    assert.equal(ok, true);
    assert.equal(fetchCalls, 0, 'offline ending must read Story Guange from cache without re-fetching');
    assert.equal(addedFaces.length, 1);
    assert.equal(addedFaces[0].family, 'Story Guange');
    assert.equal(addedFaces[0].loaded, true);
    assert.equal(addedFaces[0].source.byteLength, 6);
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
    globalThis.FontFace = prevFontFace;
  }
});

test('fetchAsset(resumable:true) resumes valid Range 206 with strong ETag/If-Range and rejects mismatched 206 Content-Range', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const stored = new Map();
  try {
    globalThis.document = { baseURI: 'http://localhost/' };
    globalThis.location = { href: 'http://localhost/', protocol: 'http:' };
    globalThis.caches = {
      async open() {
        return {
          async keys() { return [...stored.keys()].map(url => ({ url })); },
          async match(key) {
            const buf = stored.get(typeof key === 'string' ? key : key.url);
            return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
          },
          async put(key, response) {
            stored.set(typeof key === 'string' ? key : key.url, new Uint8Array(await response.arrayBuffer()));
          },
          async delete(key) { return stored.delete(typeof key === 'string' ? key : key.url); },
        };
      },
      async keys() { return []; },
      async delete() { return true; },
    };

    await clearGameAssetCache();
    resetCacheWriteLimit();
    setModelTimeouts({ responseMs: 1000, stallMs: 30 });

    // Case 1: Valid Range 206 resume with strong ETag + If-Range + identity encoding
    const fullPayload = new Uint8Array([10, 20, 30, 40, 50, 60]);
    let calls = 0;
    const seenHeaders = [];
    globalThis.fetch = async (_url, init = {}) => {
      calls++;
      seenHeaders.push({ range: init.headers?.Range || null, ifRange: init.headers?.['If-Range'] || null });
      if (calls === 1) {
        const s = new ReadableStream({ start(c) { c.enqueue(fullPayload.subarray(0, 3)); } });
        return new Response(s, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '6', 'accept-ranges': 'bytes', etag: '"v1"' },
        });
      }
      const s = new ReadableStream({ start(c) { c.enqueue(fullPayload.subarray(3)); c.close(); } });
      return new Response(s, {
        status: 206,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': '3',
          'content-range': 'bytes 3-5/6',
          etag: '"v1"',
        },
      });
    };
    const okUrl = 'http://localhost/models/range-ok.glb';
    await fetchAsset(okUrl, '合法续传', { discardBody: true, storeInCache: true, resumable: true });
    assert.equal(calls, 2);
    assert.deepEqual(seenHeaders, [
      { range: null, ifRange: null },
      { range: 'bytes=3-', ifRange: '"v1"' },
    ]);
    assert.deepEqual([...new Uint8Array(await readCachedAsset(okUrl))], [...fullPayload]);

    // Case 2: Exact repro — server responds 206 with mismatched start (bytes 1-2/4 when requesting bytes=2-)
    // Must reject, discard corrupt splice [1,2,2,3], and cleanly re-download full [1,2,3,4]
    let badCalls = 0;
    globalThis.fetch = async (_url, init = {}) => {
      badCalls++;
      if (badCalls === 1) {
        const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2])); } });
        return new Response(s, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '4', etag: '"v2"' },
        });
      }
      if (badCalls === 2) {
        assert.equal(init.headers?.Range, 'bytes=2-');
        const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([2, 3])); c.close(); } });
        return new Response(s, {
          status: 206,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '2', 'content-range': 'bytes 1-2/4', etag: '"v2"' },
        });
      }
      // Attempt 3 must NOT send Range after mismatch — must do a clean full fetch from byte 0
      assert.equal(init.headers?.Range, undefined);
      const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3, 4])); c.close(); } });
      return new Response(s, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': '4', etag: '"v2"' },
      });
    };
    const badUrl = 'http://localhost/models/range-mismatch.glb';
    const resBuf = await fetchAsset(badUrl, '失配续传', { storeInCache: true, resumable: true });
    assert.equal(badCalls, 3);
    assert.deepEqual([...new Uint8Array(resBuf)], [1, 2, 3, 4], 'must never splice [1,2,2,3]');
    assert.deepEqual([...new Uint8Array(await readCachedAsset(badUrl))], [1, 2, 3, 4]);

    // Case 3: No strong ETag/Last-Modified -> must NOT send Range header, must restart cleanly from byte 0
    let noValCalls = 0;
    globalThis.fetch = async (_url, init = {}) => {
      noValCalls++;
      assert.equal(init.headers?.Range, undefined, 'must not send Range without strong validator');
      if (noValCalls === 1) {
        const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([7, 8])); } });
        return new Response(s, { status: 200, headers: { 'content-length': '4' } });
      }
      const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([7, 8, 9, 10])); c.close(); } });
      return new Response(s, { status: 200, headers: { 'content-length': '4' } });
    };
    const noValUrl = 'http://localhost/models/no-validator.glb';
    const noValBuf = await fetchAsset(noValUrl, '无标记重试', { storeInCache: true, resumable: true });
    assert.equal(noValCalls, 2);
    assert.deepEqual([...new Uint8Array(noValBuf)], [7, 8, 9, 10]);

    // Case 4: Unexpected 206 when NO Range was sent (both default path and resumable:true) must be rejected & retried
    for (const mode of [{ resumable: false }, { resumable: true }]) {
      let unexpCalls = 0;
      globalThis.fetch = async () => {
        unexpCalls++;
        if (unexpCalls === 1) {
          return new Response(new Uint8Array([2, 3]), {
            status: 206,
            headers: { 'content-range': 'bytes 1-2/4', 'content-length': '2' },
          });
        }
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'content-length': '4', etag: '"ok"' },
        });
      };
      const u = `http://localhost/models/unexp206-${mode.resumable}.glb`;
      const buf = await fetchAsset(u, '非预期206', { storeInCache: true, expectedBytes: 4, ...mode });
      assert.equal(unexpCalls, 2, `resumable=${mode.resumable} must reject unexpected 206 and retry`);
      assert.deepEqual([...new Uint8Array(buf)], [1, 2, 3, 4]);
      assert.deepEqual([...new Uint8Array(await readCachedAsset(u))], [1, 2, 3, 4]);
    }

    // Case 5: expectedBytes mismatch (server returns 200 with shorter body) must NOT cache & must retry
    let expCalls = 0;
    globalThis.fetch = async () => {
      expCalls++;
      const data = expCalls === 1 ? new Uint8Array([1, 2]) : new Uint8Array([1, 2, 3, 4]);
      return new Response(data, { status: 200, headers: { 'content-length': String(data.byteLength) } });
    };
    const expUrl = 'http://localhost/models/expected-bytes.glb';
    await fetchAsset(expUrl, '预期长度校验', { discardBody: true, storeInCache: true, expectedBytes: 4 });
    assert.equal(expCalls, 2);
    assert.deepEqual([...new Uint8Array(await readCachedAsset(expUrl))], [1, 2, 3, 4]);

    // Case 6: Pages-like flow — first gzip+weak-ETag drops -> retry sends Range: bytes=0- -> gets strong ETag 206 -> drops -> resumes via Range: bytes=2- + If-Range
    let pagesCalls = 0;
    const pagesRanges = [];
    globalThis.fetch = async (_url, init = {}) => {
      pagesCalls++;
      pagesRanges.push({ range: init.headers?.Range || null, ifRange: init.headers?.['If-Range'] || null });
      if (pagesCalls === 1) {
        const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([9])); } });
        return new Response(s, {
          status: 200,
          headers: { 'content-encoding': 'gzip', etag: 'W/"weak-fox"' },
        });
      }
      if (pagesCalls === 2) {
        const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2])); } });
        return new Response(s, {
          status: 206,
          headers: { 'content-range': 'bytes 0-3/4', 'content-length': '4', etag: '"strong-fox"' },
        });
      }
      const s = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([3, 4])); c.close(); } });
      return new Response(s, {
        status: 206,
        headers: { 'content-range': 'bytes 2-3/4', 'content-length': '2', etag: '"strong-fox"' },
      });
    };
    const pagesUrl = 'http://localhost/models/pages-fox.glb';
    await fetchAsset(pagesUrl, 'Pages弱标记转强标记续传', { discardBody: true, storeInCache: true, expectedBytes: 4 });
    assert.equal(pagesCalls, 3);
    assert.deepEqual(pagesRanges, [
      { range: null, ifRange: null },
      { range: 'bytes=0-', ifRange: null },
      { range: 'bytes=2-', ifRange: '"strong-fox"' },
    ]);
    assert.deepEqual([...new Uint8Array(await readCachedAsset(pagesUrl))], [1, 2, 3, 4]);
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('content-addressed chunks persist across interruption & reopen, reject SHA-256 tamper, and reassemble bit-for-bit', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const buckets = new Map();
  const fakeCaches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const k = typeof key === 'string' ? key : key.url;
          const buf = store.get(k);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, response) {
          const k = typeof key === 'string' ? key : key.url;
          store.set(k, new Uint8Array(await response.arrayBuffer()));
        },
        async delete(key) {
          const k = typeof key === 'string' ? key : key.url;
          return store.delete(k);
        },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };

  function makeDom() {
    const makeEl = (id) => {
      const listeners = new Map();
      return {
        id, hidden: false, textContent: '', style: {},
        setAttribute() {},
        addEventListener(type, fn) { listeners.set(type, fn); },
        click() { listeners.get('click')?.(); },
      };
    };
    const els = new Map([
      'download-gate', 'download-start', 'download-retry', 'download-continue',
      'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
      'download-status', 'download-detail', 'download-note',
    ].map(id => [id, makeEl(id)]));
    return { els, doc: { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null } };
  }

  try {
    globalThis.caches = fakeCaches;
    globalThis.location = { href: 'http://localhost/', protocol: 'http:' };
    const { els: els1, doc: doc1 } = makeDom();
    globalThis.document = doc1;

    await clearGameAssetCache();
    resetCacheWriteLimit();
    setModelTimeouts({ responseMs: 1000, stallMs: 40 });

    const c1Raw = new Uint8Array(4096).fill(0x41);
    const c2Raw = new Uint8Array(4096).fill(0x42);
    const c3Raw = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const fullRaw = new Uint8Array(c1Raw.length + c2Raw.length + c3Raw.length);
    fullRaw.set(c1Raw, 0); fullRaw.set(c2Raw, c1Raw.length); fullRaw.set(c3Raw, c1Raw.length + c2Raw.length);

    const c1Gz = new Uint8Array(gzipSync(c1Raw, { level: 9 }));
    const c2Gz = new Uint8Array(gzipSync(c2Raw, { level: 9 }));
    const [h1, h2, h3, hFull] = await Promise.all([sha256Hex(c1Raw), sha256Hex(c2Raw), sha256Hex(c3Raw), sha256Hex(fullRaw)]);

    const chunkManifest = {
      version: 'v1-9227075',
      files: {
        'models/big.glb': {
          path: 'models/big.glb',
          bytes: fullRaw.byteLength,
          sha256: hFull,
          contentType: 'model/gltf-binary',
          chunks: [
            { key: h1.slice(0, 16), path: `assets/chunks/${h1.slice(0, 16)}.gz`, sha256: h1, rawBytes: c1Raw.byteLength, wireBytes: c1Gz.byteLength, gz: true },
            { key: h2.slice(0, 16), path: `assets/chunks/${h2.slice(0, 16)}.gz`, sha256: h2, rawBytes: c2Raw.byteLength, wireBytes: c2Gz.byteLength, gz: true },
            { key: h3.slice(0, 16), path: `assets/chunks/${h3.slice(0, 16)}.bin`, sha256: h3, rawBytes: c3Raw.byteLength, wireBytes: c3Raw.byteLength, gz: false },
          ],
        },
      },
    };
    const wireByPath = new Map([
      [`assets/chunks/${h1.slice(0, 16)}.gz`, c1Gz],
      [`assets/chunks/${h2.slice(0, 16)}.gz`, c2Gz],
      [`assets/chunks/${h3.slice(0, 16)}.bin`, c3Raw],
    ]);

    const nativeGunzip = globalThis.DecompressionStream;
    let gzipRequests = 0;
    globalThis.fetch = async () => {
      gzipRequests++;
      return new Response(c1Gz);
    };
    try {
      for (const unavailable of [undefined, class { constructor() { throw new TypeError('gzip unsupported'); } }]) {
        globalThis.DecompressionStream = unavailable;
        const gzFetch = globalThis.fetch;
        try {
          globalThis.fetch = async () => Response.json(chunkManifest);
          assert.deepEqual(await fetchChunkManifest(), chunkManifest, 'old WebViews must still use the resumable chunk path');
        } finally {
          globalThis.fetch = gzFetch;
        }

        const chunk = chunkManifest.files['models/big.glb'].chunks[0];
        await downloadAndVerifyChunk(chunk, 'http://localhost/' + chunk.path, { refresh: true });
      }
      assert.equal(gzipRequests, 2, 'each old WebView gzip chunk downloads once and still passes SHA-256');
    } finally {
      globalThis.DecompressionStream = nativeGunzip;
    }

    const rangeChunk = chunkManifest.files['models/big.glb'].chunks[0];
    const rangeUrl = 'http://localhost/' + rangeChunk.path;
    const stable = { 'accept-ranges': 'bytes', etag: '"test-chunk"' };
    const first = Math.floor(c1Gz.byteLength / 2);
    let rangeCalls = [];
    globalThis.fetch = async (url, options) => {
      rangeCalls.push({ url, headers: options?.headers });
      if (rangeCalls.length === 1) return new Response(c1Gz.slice(0, first), { headers: stable });
      return new Response(c1Gz.slice(first), { status: 206, headers: {
        ...stable, 'content-range': `bytes ${first}-${c1Gz.length - 1}/${c1Gz.length}`,
      } });
    };
    await downloadAndVerifyChunk(rangeChunk, rangeUrl, { refresh: true });
    assert.equal(rangeCalls.length, 2);
    assert.deepEqual(rangeCalls[1], { url: rangeUrl, headers: { Range: `bytes=${first}-`, 'If-Range': '"test-chunk"' } });

    rangeCalls = [];
    globalThis.fetch = async (url, options) => {
      rangeCalls.push(options?.headers);
      if (rangeCalls.length === 1) return new Response(c1Gz.slice(0, first), { headers: stable });
      if (rangeCalls.length === 2) return new Response(c1Gz.slice(first - 1), { status: 206, headers: {
        ...stable, 'content-range': `bytes ${first - 1}-${c1Gz.length - 1}/${c1Gz.length}`,
      } });
      return new Response(c1Gz, { headers: stable });
    };
    await downloadAndVerifyChunk(rangeChunk, rangeUrl, { refresh: true });
    assert.equal(rangeCalls.length, 3);
    assert.equal(rangeCalls[2], undefined, 'Wrong Content-Range must restart the chunk once, not corrupt the stored copy.');

    rangeCalls = [];
    globalThis.fetch = async (url, options) => {
      rangeCalls.push(options?.headers);
      return new Response(rangeCalls.length === 1 ? c1Gz.slice(0, first) : c1Gz, { headers: stable });
    };
    await downloadAndVerifyChunk(rangeChunk, rangeUrl, { refresh: true });
    assert.equal(rangeCalls.length, 2, 'A proxy ignoring Range can reuse the same 200 response instead of downloading it twice.');
    assert.ok(rangeCalls[1]?.Range);

    let tamperCalls = 0;
    globalThis.fetch = async () => {
      tamperCalls++;
      const payload = tamperCalls === 1 ? new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]) : c3Raw;
      return new Response(payload, { status: 200 });
    };
    await downloadAndVerifyChunk(chunkManifest.files['models/big.glb'].chunks[2], `http://localhost/assets/chunks/${h3.slice(0, 16)}.bin`);
    assert.equal(tamperCalls, 2, 'corrupted chunk must fail SHA-256 and retry');

    await clearGameAssetCache();
    const miniManifest = [{ path: 'models/big.glb', url: 'http://localhost/models/big.glb', label: '大模型', bytes: fullRaw.byteLength }];

    globalThis.fetch = async (url) => {
      const rel = String(url).replace('http://localhost/', '').split('?')[0];
      if (rel.includes(h2.slice(0, 16))) return new Response(null, { status: 400 });
      return new Response(wireByPath.get(rel), { status: 200 });
    };
    const p1 = runDownloadGate({
      manifest: miniManifest,
      concurrency: 1,
      useChunkedDownload: true,
      chunkBase: '/',
      chunkManifestOverride: chunkManifest,
      onReady() {},
    });
    await new Promise(r => setTimeout(r, 15));
    els1.get('download-start').click();
    await new Promise(r => setTimeout(r, 60));
    const persistedAfterInterrupt = await listCachedChunkKeys();
    assert.equal(persistedAfterInterrupt.has(h1.slice(0, 16)), true, 'verified chunk 1 must persist on disk after interruption');

    const { els: els2, doc: doc2 } = makeDom();
    globalThis.document = doc2;
    const run2Fetches = [];
    globalThis.fetch = async (url) => {
      const rel = String(url).replace('http://localhost/', '').split('?')[0];
      run2Fetches.push(rel);
      return new Response(wireByPath.get(rel), { status: 200 });
    };
    let entered = false;
    const p2 = runDownloadGate({
      manifest: miniManifest,
      concurrency: 2,
      useChunkedDownload: true,
      chunkBase: '/',
      chunkManifestOverride: chunkManifest,
      onReady() { entered = true; },
    });
    await new Promise(r => setTimeout(r, 15));
    const initialPctOnReopen = parseInt(els2.get('download-progress-percent').textContent, 10);
    assert.ok(initialPctOnReopen > 0, `reopen must preserve verified chunk progress, got ${initialPctOnReopen}%`);
    els2.get('download-start').click();
    await p2;

    assert.equal(entered, true);
    assert.equal(run2Fetches.some(p => p.includes(h1.slice(0, 16))), false, 'reopen must NOT re-download verified chunk 1');
    const assembled = await readCachedAsset('http://localhost/models/big.glb');
    assert.equal(await sha256Hex(assembled), hFull, 'reassembled file must match original SHA-256 bit-for-bit');
    assert.equal((await listCachedChunkKeys()).size, 0, 'temporary chunks must be freed immediately after reassembly');

    buckets.set('unrelated-cache', new Map([['k', new Uint8Array([1])]]));
    await clearGameAssetCache();
    assert.equal(buckets.has(CHUNK_CACHE_NAME), false);
    assert.equal(buckets.has('unrelated-cache'), true);
    void p1;
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('downloadAndVerifyChunk never cancels a steady slow stream and completes in 1 fetch request', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const buckets = new Map();
  globalThis.document = { baseURI: 'http://localhost/' };
  globalThis.location = { href: 'http://localhost/', protocol: 'http:' };
  globalThis.caches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const buf = store.get(typeof key === 'string' ? key : key.url);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, res) {
          store.set(typeof key === 'string' ? key : key.url, new Uint8Array(await res.arrayBuffer()));
        },
        async delete(key) { return store.delete(typeof key === 'string' ? key : key.url); },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };

  try {
    await clearGameAssetCache();
    resetCacheWriteLimit();
    setModelTimeouts({ responseMs: 2000, stallMs: 250 });

    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const hash = await sha256Hex(payload);
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      // Drip 1 byte every 40ms (~25 B/s, far below old 16 KiB/s threshold) — must complete in 1 request
      const stream = new ReadableStream({
        start(controller) {
          payload.forEach((b, idx) => {
            setTimeout(() => {
              controller.enqueue(new Uint8Array([b]));
              if (idx === payload.length - 1) controller.close();
            }, (idx + 1) * 40);
          });
        },
      });
      return new Response(stream, { status: 200 });
    };

    const meta = {
      key: hash.slice(0, 16),
      path: `assets/chunks/${hash.slice(0, 16)}.bin`,
      sha256: hash,
      rawBytes: payload.byteLength,
      wireBytes: payload.byteLength,
      gz: false,
    };
    const res = await downloadAndVerifyChunk(meta, `http://localhost/${meta.path}`);
    assert.equal(fetchCalls, 1, 'steady slow stream must complete in a single request without low-speed abort');
    assert.equal(res.retries, 0);
    assert.equal(res.quotaExceeded, false);
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

for (const mode of ['shared', 'two-missing', 'repeat-missing', 'chunk-404']) test({
  shared: 'shared content-addressed chunks stay persisted until all referencing files finish and corrupt cached chunks re-fetch',
  'two-missing': 'opening gate repairs two distinct missing chunks during reassembly and does not round up to 100%',
  'repeat-missing': 'opening gate attempts a repair only once for the same repeatedly missing chunk',
  'chunk-404': 'opening gate uses the original only for the file whose chunk URL returns 404',
}[mode], async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const buckets = new Map();
  const disappearOnRead = new Set();
  let observedIncompletePercent;
  globalThis.caches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const url = typeof key === 'string' ? key : key.url;
          if (name === CHUNK_CACHE_NAME && disappearOnRead.has(url)) {
            if (mode === 'two-missing') disappearOnRead.delete(url);
            observedIncompletePercent = els.get('download-progress-percent').textContent;
            return undefined;
          }
          const buf = store.get(url);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, res) {
          store.set(typeof key === 'string' ? key : key.url, new Uint8Array(await res.arrayBuffer()));
        },
        async delete(key) { return store.delete(typeof key === 'string' ? key : key.url); },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };
  const els = new Map();
  for (const id of [
    'download-gate', 'download-start', 'download-retry', 'download-continue',
    'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
    'download-status', 'download-detail', 'download-note',
  ]) {
    const listeners = new Map();
    els.set(id, {
      id, hidden: id === 'download-retry', textContent: '', style: {},
      setAttribute() {},
      addEventListener(t, fn) { listeners.set(t, fn); },
      click() { listeners.get('click')?.(); },
    });
  }
  globalThis.document = { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null };
  globalThis.location = { href: 'http://localhost/', protocol: 'http:' };

  try {
    await clearGameAssetCache();
    resetCacheWriteLimit();

    const shared = new Uint8Array([11, 22, 33, 44]);
    const uniqA = new Uint8Array([1, 2, 3, 4]);
    const uniqB = new Uint8Array([5, 6, 7, 8]);
    const fullA = new Uint8Array([...shared, ...uniqA]);
    const fullB = new Uint8Array([...shared, ...uniqB]);
    const [hS, hA, hB, hFullA, hFullB] = await Promise.all([
      sha256Hex(shared), sha256Hex(uniqA), sha256Hex(uniqB), sha256Hex(fullA), sha256Hex(fullB),
    ]);

    const cShared = { key: hS.slice(0, 16), path: `assets/chunks/${hS.slice(0, 16)}.bin`, sha256: hS, rawBytes: 4, wireBytes: 4, gz: false };
    const cUniqA = { key: hA.slice(0, 16), path: `assets/chunks/${hA.slice(0, 16)}.bin`, sha256: hA, rawBytes: 4, wireBytes: 4, gz: false };
    const cUniqB = { key: hB.slice(0, 16), path: `assets/chunks/${hB.slice(0, 16)}.bin`, sha256: hB, rawBytes: 4, wireBytes: 4, gz: false };

    const chunkManifest = {
      version: 'v1-9227075',
      files: {
        'models/a.glb': { path: 'models/a.glb', bytes: 8, sha256: hFullA, contentType: 'model/gltf-binary', chunks: [cShared, cUniqA] },
        'models/b.glb': { path: 'models/b.glb', bytes: 8, sha256: hFullB, contentType: 'model/gltf-binary', chunks: [cShared, cUniqB] },
      },
    };
    const wire = new Map([
      [cShared.path, shared],
      [cUniqA.path, uniqA],
      [cUniqB.path, uniqB],
    ]);

    // Pre-seed a CORRUPT cached shared chunk -> must be detected by SHA-256 check, cleared, and re-fetched
    const chunkStore = await globalThis.caches.open(CHUNK_CACHE_NAME);
    const keyUrl = chunk => `http://localhost/__drv_chunk__/${chunk.key}`;
    if (mode === 'shared') {
      await chunkStore.put(keyUrl(cShared), new Response(new Uint8Array([99, 99, 99, 99])));
    } else if (mode !== 'chunk-404') {
      for (const [chunk, bytes] of [[cShared, shared], [cUniqA, uniqA], [cUniqB, uniqB]]) {
        await chunkStore.put(keyUrl(chunk), new Response(bytes));
      }
      disappearOnRead.add(keyUrl(cShared));
      if (mode === 'two-missing') disappearOnRead.add(keyUrl(cUniqA));
    }

    const fetchCounts = new Map();
    globalThis.fetch = async (url) => {
      const rel = String(url).replace('http://localhost/', '').split('?')[0];
      fetchCounts.set(rel, (fetchCounts.get(rel) || 0) + 1);
      if (mode === 'chunk-404') {
        if (rel === cUniqA.path) return new Response(null, { status: 404 });
        if (rel === 'models/a.glb') return new Response(fullA);
      }
      return new Response(wire.get(rel), { status: 200 });
    };

    const miniManifest = [
      { path: 'models/a.glb', url: 'http://localhost/models/a.glb', label: 'A', bytes: 8 },
      { path: 'models/b.glb', url: 'http://localhost/models/b.glb', label: 'B', bytes: 8 },
    ];
    let entered = false;
    const p = runDownloadGate({
      manifest: miniManifest,
      concurrency: 1,
      useChunkedDownload: true,
      chunkBase: '/',
      chunkManifestOverride: chunkManifest,
      onReady() { entered = true; },
    });
    await new Promise(r => setTimeout(r, 15));
    els.get('download-start').click();
    if (mode === 'repeat-missing') {
      const deadline = performance.now() + 1000;
      while (els.get('download-retry').hidden && performance.now() < deadline) {
        await new Promise(r => setTimeout(r, 5));
      }
      assert.equal(entered, false);
      assert.equal(els.get('download-retry').hidden, false);
      assert.equal(fetchCounts.get(cShared.path), 1, 'one shared repair even with multiple referring files');
      assert.ok(Number.parseInt(observedIncompletePercent, 10) < 100);
      return;
    }

    let timeout;
    try {
      await Promise.race([p, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('missing chunks were not repaired')), 1000);
      })]);
    } finally { clearTimeout(timeout); }
    if (mode === 'two-missing') {
      assert.equal(fetchCounts.get(cUniqA.path), 1);
      assert.equal(fetchCounts.get(cUniqB.path), undefined);
      assert.ok(Number.parseInt(observedIncompletePercent, 10) < 100);
    }

    assert.equal(entered, true);
    assert.equal(await sha256Hex(await readCachedAsset('http://localhost/models/a.glb')), hFullA);
    assert.equal(await sha256Hex(await readCachedAsset('http://localhost/models/b.glb')), hFullB);
    if (mode === 'chunk-404') {
      assert.equal(fetchCounts.get(cUniqA.path), 1);
      assert.equal(fetchCounts.get('models/a.glb'), 1);
      assert.equal(fetchCounts.get('models/b.glb'), undefined);
    }
    // Shared chunk must have been fetched once (after clearing corrupt pre-seed) and reused by B before deletion
    assert.equal(fetchCounts.get(cShared.path), 1, 'shared chunk must stay alive until B finishes without re-fetching');
    assert.equal((await listCachedChunkKeys()).size, 0, 'all chunks freed after both A and B finish');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('final persistent-cache audit detects mid-download cache eviction and re-downloads missing item before entering', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const buckets = new Map();
  globalThis.caches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const buf = store.get(typeof key === 'string' ? key : key.url);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, res) {
          store.set(typeof key === 'string' ? key : key.url, new Uint8Array(await res.arrayBuffer()));
        },
        async delete(key) { return store.delete(typeof key === 'string' ? key : key.url); },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };
  const els = new Map();
  for (const id of [
    'download-gate', 'download-start', 'download-retry',
    'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
    'download-status', 'download-detail', 'download-note',
  ]) {
    const listeners = new Map();
    els.set(id, {
      id, hidden: false, textContent: '', style: {},
      setAttribute() {},
      addEventListener(t, fn) { listeners.set(t, fn); },
      click() { listeners.get('click')?.(); },
    });
  }
  globalThis.document = { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null };
  globalThis.location = { href: 'http://localhost/', protocol: 'http:' };

  try {
    await clearGameAssetCache();
    resetCacheWriteLimit();

    const fetched = [];
    let evictedOnce = false;
    globalThis.fetch = async (url) => {
      const s = String(url).split('?')[0];
      fetched.push(s);
      // 模拟下载第二项时，系统清理了第一项的持久缓存
      if (s.endsWith('/b.glb') && !evictedOnce) {
        evictedOnce = true;
        for (const store of buckets.values()) store.delete('http://localhost/models/a.glb');
      }
      const bytes = new Uint8Array(s.endsWith('/a.glb') ? 8 : 4);
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
    };

    const miniManifest = [
      { path: 'models/a.glb', url: 'http://localhost/models/a.glb', label: 'A', bytes: 8 },
      { path: 'models/b.glb', url: 'http://localhost/models/b.glb', label: 'B', bytes: 4 },
    ];
    let entered = false;
    const p = runDownloadGate({
      manifest: miniManifest,
      concurrency: 1,
      useChunkedDownload: false,
      onReady() { entered = true; },
    });
    await new Promise(r => setTimeout(r, 10));
    els.get('download-start').click();
    await p;

    assert.equal(entered, true);
    assert.equal(fetched.filter(u => u.endsWith('/a.glb')).length, 2, 'evicted item must be detected and re-downloaded before entering');
    assert.ok(await readCachedAsset('http://localhost/models/a.glb'), 'a.glb must exist on disk at entry');
    assert.ok(await readCachedAsset('http://localhost/models/b.glb'), 'b.glb must exist on disk at entry');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('same-tab sessionStorage reload auto-resumes partial chunks without re-clicking and clears intent on completion', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevSession = globalThis.sessionStorage;

  const buckets = new Map();
  globalThis.caches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const buf = store.get(typeof key === 'string' ? key : key.url);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, res) {
          store.set(typeof key === 'string' ? key : key.url, new Uint8Array(await res.arrayBuffer()));
        },
        async delete(key) { return store.delete(typeof key === 'string' ? key : key.url); },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };
  const sessionMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => sessionMap.get(k) ?? null,
    setItem: (k, v) => { sessionMap.set(k, String(v)); },
    removeItem: (k) => { sessionMap.delete(k); },
  };
  function makeDom() {
    const els = new Map();
    for (const id of [
      'download-gate', 'download-start', 'download-retry',
      'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
      'download-status', 'download-detail', 'download-note',
    ]) {
      const listeners = new Map();
      els.set(id, {
        id, hidden: false, textContent: '', style: {},
        setAttribute() {},
        addEventListener(t, fn) { listeners.set(t, fn); },
        click() { listeners.get('click')?.(); },
      });
    }
    return { els, doc: { baseURI: 'http://localhost/', getElementById: id => els.get(id) ?? null } };
  }

  try {
    globalThis.location = { href: 'http://localhost/', protocol: 'http:' };
    await clearGameAssetCache();
    resetCacheWriteLimit();

    const c1 = new Uint8Array([1, 2, 3, 4]);
    const c2 = new Uint8Array([5, 6, 7, 8]);
    const full = new Uint8Array([...c1, ...c2]);
    const [h1, h2, hFull] = await Promise.all([sha256Hex(c1), sha256Hex(c2), sha256Hex(full)]);
    const chunkManifest = {
      version: 'v1-9227075',
      files: {
        'models/resume.glb': {
          path: 'models/resume.glb', bytes: 8, sha256: hFull, contentType: 'model/gltf-binary',
          chunks: [
            { key: h1.slice(0, 16), path: `assets/chunks/${h1.slice(0, 16)}.bin`, sha256: h1, rawBytes: 4, wireBytes: 4, gz: false },
            { key: h2.slice(0, 16), path: `assets/chunks/${h2.slice(0, 16)}.bin`, sha256: h2, rawBytes: 4, wireBytes: 4, gz: false },
          ],
        },
      },
    };
    const wire = new Map([
      [`assets/chunks/${h1.slice(0, 16)}.bin`, c1],
      [`assets/chunks/${h2.slice(0, 16)}.bin`, c2],
    ]);
    const miniManifest = [{ path: 'models/resume.glb', url: 'http://localhost/models/resume.glb', label: '续传', bytes: 8 }];

    // 第一次打开：点击下载，块 1 成功落盘，块 2 失败模拟切后台冻结/中断
    const { els: els1, doc: doc1 } = makeDom();
    globalThis.document = doc1;
    globalThis.fetch = async (url) => {
      const rel = String(url).replace('http://localhost/', '').split('?')[0];
      if (rel.includes(h2.slice(0, 16))) return new Response(null, { status: 400 });
      return new Response(wire.get(rel), { status: 200 });
    };
    const p1 = runDownloadGate({
      manifest: miniManifest, concurrency: 1, useChunkedDownload: true, chunkBase: '/', chunkManifestOverride: chunkManifest, onReady() {},
    });
    await new Promise(r => setTimeout(r, 15));
    els1.get('download-start').click();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(sessionMap.get('drv-preload-intent-v1'), '1', 'clicking start must persist same-tab download intent');
    void p1;

    // 模拟同标签重载：无需再点击任何按钮，自动接着已有块 1 续下块 2 并进入游戏
    const { doc: doc2 } = makeDom();
    globalThis.document = doc2;
    const reloadFetches = [];
    globalThis.fetch = async (url) => {
      const rel = String(url).replace('http://localhost/', '').split('?')[0];
      reloadFetches.push(rel);
      return new Response(wire.get(rel), { status: 200 });
    };
    let entered = false;
    await runDownloadGate({
      manifest: miniManifest, concurrency: 1, useChunkedDownload: true, chunkBase: '/', chunkManifestOverride: chunkManifest,
      onReady() { entered = true; },
    });
    assert.equal(entered, true, 'same-tab reload must auto-resume and enter without clicking again');
    assert.equal(reloadFetches.some(r => r.includes(h1.slice(0, 16))), false, 'reload auto-resume must reuse persisted chunk 1');
    assert.equal(sessionMap.has('drv-preload-intent-v1'), false, 'download intent must be cleared once entered');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
    globalThis.sessionStorage = prevSession;
  }
});

for (const overlappingWake of [false, true]) test(
  overlappingWake
    ? 'foreground and online wakes during a failing asset batch coalesce after it releases the lock'
    : 'visibilitychange and online events auto-resume missing items without re-clicking and detach on entry',
  async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevSession = globalThis.sessionStorage;

  const buckets = new Map();
  globalThis.caches = {
    async open(name) {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const store = buckets.get(name);
      return {
        async keys() { return [...store.keys()].map(url => ({ url })); },
        async match(key) {
          const buf = store.get(typeof key === 'string' ? key : key.url);
          return buf ? new Response(buf.slice(0), { status: 200 }) : undefined;
        },
        async put(key, res) {
          store.set(typeof key === 'string' ? key : key.url, new Uint8Array(await res.arrayBuffer()));
        },
        async delete(key) { return store.delete(typeof key === 'string' ? key : key.url); },
      };
    },
    async keys() { return [...buckets.keys()]; },
    async delete(name) { return buckets.delete(name); },
  };
  const sessionMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => sessionMap.get(k) ?? null,
    setItem: (k, v) => { sessionMap.set(k, String(v)); },
    removeItem: (k) => { sessionMap.delete(k); },
  };
  const docListeners = new Map();
  const winListeners = new Map();
  const els = new Map();
  for (const id of [
    'download-gate', 'download-start', 'download-retry',
    'download-progress-wrap', 'download-progress-bar', 'download-progress-percent',
    'download-status', 'download-detail', 'download-note',
  ]) {
    const listeners = new Map();
    els.set(id, {
      id, hidden: false, textContent: '', style: {},
      setAttribute() {},
      addEventListener(t, fn) { listeners.set(t, fn); },
      click() { listeners.get('click')?.(); },
    });
  }
  globalThis.document = {
    baseURI: 'http://localhost/',
    hidden: false,
    getElementById: id => els.get(id) ?? null,
    addEventListener(t, fn) { docListeners.set(t, fn); },
    removeEventListener(t, fn) { if (docListeners.get(t) === fn) docListeners.delete(t); },
  };
  globalThis.window = {
    addEventListener(t, fn) { winListeners.set(t, fn); },
    removeEventListener(t, fn) { if (winListeners.get(t) === fn) winListeners.delete(t); },
  };
  globalThis.location = { href: 'http://localhost/', protocol: 'http:' };

  try {
    await clearGameAssetCache();
    resetCacheWriteLimit();

    let failSecond = true;
    let signalFailureStarted;
    let releaseFailure;
    const failureStarted = new Promise(resolve => { signalFailureStarted = resolve; });
    const failureHeld = new Promise(resolve => { releaseFailure = resolve; });
    const fetched = [];
    globalThis.fetch = async (url) => {
      const s = String(url).split('?')[0];
      fetched.push(s);
      if (s.endsWith('/b.glb') && failSecond) {
        signalFailureStarted();
        if (overlappingWake) await failureHeld;
        return new Response(null, { status: 400 });
      }
      const bytes = new Uint8Array(s.endsWith('/a.glb') ? 8 : 4);
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
    };
    const miniManifest = [
      { path: 'models/a.glb', url: 'http://localhost/models/a.glb', label: 'A', bytes: 8 },
      { path: 'models/b.glb', url: 'http://localhost/models/b.glb', label: 'B', bytes: 4 },
    ];
    let entered = false;
    const p = runDownloadGate({
      manifest: miniManifest, concurrency: 1, useChunkedDownload: false,
      onReady() { entered = true; },
    });
    await new Promise(r => setTimeout(r, 10));
    els.get('download-start').click();
    if (overlappingWake) {
      await failureStarted;
      assert.equal(entered, false);
      winListeners.get('online')?.();
      docListeners.get('resume')?.();
      docListeners.get('visibilitychange')?.();
      assert.equal(fetched.filter(u => u.endsWith('/b.glb')).length, 1, 'no extra batch while the first is active');
      failSecond = false;
      releaseFailure();
    } else {
      await new Promise(r => setTimeout(r, 40));
      assert.equal(entered, false);
      assert.equal(els.get('download-retry').hidden, false);
      failSecond = false;
      docListeners.get('visibilitychange')?.();
    }

    let deadline;
    try {
      await Promise.race([
        p,
        new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error('automatic retry did not start')), 1000);
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
    assert.equal(fetched.filter(u => u.endsWith('/b.glb')).length, 2, 'one retry for the missing file');

    assert.equal(entered, true);
    assert.equal(fetched.filter(u => u.endsWith('/a.glb')).length, 1, 'auto-resume must not re-download cached a.glb');
    assert.equal(docListeners.size, 0, 'document lifecycle listeners must detach on entry');
    assert.equal(winListeners.size, 0, 'window lifecycle listeners must detach on entry');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.sessionStorage = prevSession;
  }
});
