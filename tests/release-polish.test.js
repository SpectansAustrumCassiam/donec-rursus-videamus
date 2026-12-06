import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createResolutionBudget } from '../src/render/resolution.js';
import { createRenderGate, prepareModels } from '../src/art/source-gltf.js';
import { ActManager } from '../src/act-manager.js';
import { getPerfReport, resetPerfReport } from '../src/perf-timing.js';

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

test('source files keep spoiler-free waiting text and preserve download gate required notices', async () => {
  const indexHtml = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('下载游戏资源'), 'index.html must keep pre-game download button');
  assert.ok(
    indexHtml.includes('资源下载完成后进入游戏，游戏结束后会自动清除本次下载的资源'),
    'index.html must keep exact auto-cleanup notice',
  );
  assert.ok(indexHtml.includes('按场景加载继续玩'), 'index.html must keep on-demand fallback button');

  const downloadGate = await fs.readFile(path.join(ROOT, 'src/download-gate.js'), 'utf8');
  assert.ok(!downloadGate.includes('当前：'), 'must not display current downloading item name');
  assert.ok(!downloadGate.includes('currentLabel'), 'must not track currentLabel for player-facing progress');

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

  // 1 slow frame (4.0s) fades out cleanly to opacity 1 and enters 'b'
  manager.update(0.06, true, 4.0);
  assert.equal(manager.currentId, 'b');
  assert.equal(manager.phase, 'in');

  // Must remain blocked while prepareRender() is false
  manager.update(0.06, true, 4.0);
  assert.equal(manager.phase, 'in');
  assert.equal(manager.opacity, 1);

  // Once ready, 1 slow frame finishes fade-in and records transition timing
  gateReady = true;
  manager.update(0.06, true, 4.0);
  assert.equal(manager.phase, 'idle');
  assert.equal(manager.opacity, 0);

  const report = getPerfReport();
  assert.ok(report.recent.some(e => e.stage === 'transition' && e.label === 'act:b'));
});

test('garden-exit boxStep cap and water reflection optimizations are wired', async () => {
  const gardenExit = await fs.readFile(path.join(ROOT, 'src/art/garden-exit.js'), 'utf8');
  assert.ok(gardenExit.includes('const boxStep = Math.min(Math.max(frameSeconds, delta), 1.5);'));
  assert.ok(gardenExit.includes("recordTiming('sequence', 'garden-toolbox-bridge'"));

  const gardenWater = await fs.readFile(path.join(ROOT, 'src/art/garden-water.js'), 'utf8');
  assert.ok(gardenWater.includes('samples: handheld ? 0 : 2'));
  assert.ok(gardenWater.includes('GARDEN_EXIT_Z + 1.5'));

  const kongshuiWater = await fs.readFile(path.join(ROOT, 'src/art/kongshui-water.js'), 'utf8');
  assert.ok(kongshuiWater.includes('const reflSide = handheld ? 768 : 1024;'));
  assert.ok(kongshuiWater.includes('lastReflCamPos'));
});
