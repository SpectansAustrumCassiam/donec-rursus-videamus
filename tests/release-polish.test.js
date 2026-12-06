import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createResolutionBudget } from '../src/render/resolution.js';
import { createRenderGate, fetchAsset, prepareModels, setModelTimeouts } from '../src/art/source-gltf.js';
import { ActManager } from '../src/act-manager.js';
import { getPerfReport, resetPerfReport } from '../src/perf-timing.js';
import { runDownloadGate } from '../src/download-gate.js';
import { clearGameAssetCache, isCacheWriteLimited, readCachedAsset, resetCacheWriteLimit, writeCachedAsset } from '../src/asset-cache.js';
import { ensureLetterFont } from '../src/art/letter-font.js';
import { downloadAndUnpackLosslessPack } from '../src/lossless-pack.js';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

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
  assert.ok(indexHtml.includes('按场景加载继续玩'), 'index.html must keep on-demand fallback button');
  assert.ok(indexHtml.includes('id="download-progress-percent"'), 'percentage must be separate element on progress bar');

  const downloadGate = await fs.readFile(path.join(ROOT, 'src/download-gate.js'), 'utf8');
  assert.ok(!downloadGate.includes('当前：'), 'must not display current downloading item name');
  assert.ok(!downloadGate.includes('加载中… ${'), 'must not append percentage to 加载中…');

  // Behavioral check: exact "加载中…", separate percent, and LPT largest-first order
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevCaches = globalThis.caches;

  try {
    globalThis.caches = {
      async open() {
        return {
          async keys() { return []; },
          async match() { return undefined; },
          async put() {},
        };
      },
      async keys() { return []; },
      async delete() { return true; },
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
      'download-gate', 'download-start', 'download-retry', 'download-continue',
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
    assert.ok(seenPercents.has('100%'), 'separate progress percent element must update independently');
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
        text === '加载中…' || text === '加载失败，请重试。',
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

  try {
    globalThis.caches = {
      async open() {
        return {
          async keys() { return []; },
          async match() { return undefined; },
          async put() {},
        };
      },
      async keys() { return []; },
      async delete() { return true; },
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
      'download-gate', 'download-start', 'download-retry', 'download-continue',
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

test('fetchAsset resumes mid-stream drop via HTTP Range 206 without discarding received bytes', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const stored = new Map();
  const rangeHeaders = [];
  const fullPayload = new Uint8Array([10, 20, 30, 40, 50, 60]);
  let calls = 0;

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

    globalThis.fetch = async (_url, init = {}) => {
      calls++;
      const range = init.headers?.Range || null;
      rangeHeaders.push(range);
      if (calls === 1) {
        const s = new ReadableStream({
          start(c) { c.enqueue(fullPayload.subarray(0, 3)); },
        });
        return new Response(s, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '6', 'accept-ranges': 'bytes' },
        });
      }
      assert.equal(range, 'bytes=3-', 'retry must resume from exact byte offset 3');
      const s = new ReadableStream({
        start(c) { c.enqueue(fullPayload.subarray(3)); c.close(); },
      });
      return new Response(s, {
        status: 206,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': '3',
          'content-range': 'bytes 3-5/6',
        },
      });
    };

    const url = 'http://localhost/models/range-resume.glb';
    await fetchAsset(url, '续传测试', { discardBody: true, storeInCache: true, resumable: true });
    assert.equal(calls, 2);
    assert.deepEqual(rangeHeaders, [null, 'bytes=3-']);
    assert.equal(isCacheWriteLimited(), false);
    const cached = await readCachedAsset(url);
    assert.deepEqual([...new Uint8Array(cached)], [...fullPayload]);
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('lossless pack streams through DecompressionStream with Range resume and exact SHA-256 match', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  const aBytes = Buffer.from('A'.repeat(4096) + 'dragon-throne-tail');
  const bBytes = Buffer.from('B'.repeat(2048) + 'toolbox-tail');
  const packBuf = gzipSync(Buffer.concat([aBytes, bBytes]), { level: 9 });
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  const stored = new Map();
  const cachedSet = new Set();
  let calls = 0;
  const splitAt = Math.floor(packBuf.byteLength / 2);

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

    globalThis.fetch = async (_url, init = {}) => {
      calls++;
      if (calls === 1) {
        const s = new ReadableStream({
          start(c) { c.enqueue(new Uint8Array(packBuf.subarray(0, splitAt))); },
        });
        return new Response(s, {
          status: 200,
          headers: { 'content-length': String(packBuf.byteLength), 'accept-ranges': 'bytes' },
        });
      }
      assert.equal(init.headers?.Range, `bytes=${splitAt}-`);
      const rest = packBuf.subarray(splitAt);
      const s = new ReadableStream({
        start(c) { c.enqueue(new Uint8Array(rest)); c.close(); },
      });
      return new Response(s, {
        status: 206,
        headers: {
          'content-length': String(rest.byteLength),
          'content-range': `bytes ${splitAt}-${packBuf.byteLength - 1}/${packBuf.byteLength}`,
        },
      });
    };

    const urlA = 'http://localhost/models/a.glb';
    const urlB = 'http://localhost/models/b.glb';
    const res = await downloadAndUnpackLosslessPack({
      packUrl: 'http://localhost/assets/core-lossless-pack.gz',
      packBytes: packBuf.byteLength,
      entries: [
        { path: 'models/a.glb', bytes: aBytes.byteLength, contentType: 'model/gltf-binary' },
        { path: 'models/b.glb', bytes: bBytes.byteLength, contentType: 'model/gltf-binary' },
      ],
      urlByPath: new Map([['models/a.glb', urlA], ['models/b.glb', urlB]]),
      cachedSet,
    });

    assert.equal(calls, 2);
    assert.equal(res.unpackedCount, 2);
    assert.equal(res.quotaExceeded, false);
    assert.equal(isCacheWriteLimited(), false);
    assert.equal(sha(Buffer.from(await readCachedAsset(urlA))), sha(aBytes));
    assert.equal(sha(Buffer.from(await readCachedAsset(urlB))), sha(bBytes));
  } finally {
    setModelTimeouts({ responseMs: 45000, stallMs: 30000 });
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});
