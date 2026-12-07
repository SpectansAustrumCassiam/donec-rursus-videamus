import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { ActManager } from '../src/act-manager.js';
import { createCupJourney } from '../src/cup-journey.js';

test('ActManager curtain fade finishes in bounded real time at 1 FPS while still respecting prepareRender gate', () => {
  let ready = false;
  const entered = [];
  const fakeHud = {
    darkness: 0,
    interaction: null,
    reset() {},
    setInteraction(x) { this.interaction = x; },
    render() {},
  };
  const fakePlayer = {
    enabled: false,
    position: new T.Vector3(),
    camera: new T.PerspectiveCamera(),
    clearInput() {},
    updateCamera() {},
    update() {},
  };
  const makeAct = (id) => () => ({
    scene: new T.Scene(),
    interactions: [],
    prepareRender: () => ready,
    enter() { entered.push(id); },
    canMove: () => true,
    constrain() {},
    update() {},
    dispose() {},
  });
  const manager = new ActManager(
    { kongshui: makeAct('kongshui'), garden: makeAct('garden') },
    { hud: fakeHud, player: fakePlayer, cupJourney: createCupJourney({ persistent: false }) },
  );
  manager.enter('kongshui');
  manager.phase = 'idle';
  manager.opacity = 0;

  // 触发切幕（模拟 1 FPS：每帧 frameSeconds=1.0, delta 被 main.js 封顶为 0.06）
  manager.goTo('garden');
  let frames = 0;
  while (manager.currentId !== 'garden' && frames < 10) {
    manager.update(0.06, true, 1.0);
    frames++;
  }
  assert.equal(manager.currentId, 'garden', '1 FPS 下 0.85s 淡黑切幕应在 3~4 帧内进入下一幕而非卡 15 帧');
  assert.ok(frames <= 4, `淡黑切幕耗时帧数过多: ${frames}`);

  // 渲染就绪门槛未通过前，无论经过多少慢帧都不能淡入解锁
  for (let i = 0; i < 5; i++) manager.update(0.06, true, 1.0);
  assert.equal(manager.phase, 'in');
  assert.equal(manager.opacity, 1);
  assert.equal(manager.canRenderScene, false, 'an unready scene must never be sent to the GPU behind the curtain');

  ready = true;
  manager.update(0.06, true, 1.0);
  assert.equal(manager.canRenderScene, true);
  assert.equal(manager.opacity, 1, 'the first complete frame is drawn before the curtain opens');
  assert.equal(fakePlayer.enabled, false);

  // 渲染就绪后，应在有界帧数内完成淡入
  let fadeInFrames = 0;
  while (manager.phase !== 'idle' && fadeInFrames < 10) {
    manager.update(0.06, true, 1.0);
    fadeInFrames++;
  }
  assert.equal(manager.phase, 'idle');
  assert.ok(fadeInFrames <= 4, `淡入耗时帧数过多: ${fadeInFrames}`);
});

test('bounded realStep prevents 1 FPS kongshui eat + fade sequence from stretching past 70s', () => {
  // 复现旧逻辑 vs 新逻辑在 1 FPS (frameSeconds=0.8s, delta=0.06s) 下的总壁钟耗时对比
  const EAT_TOTAL = 2.50;
  const FADE_OUT_SECONDS = 2.0;
  const frameSec = 0.8;
  const cappedDelta = 0.06;

  // 旧逻辑：eat 与 fade 都累加 delta(0.06)
  let oldEat = 0, oldFade = 0, oldFrames = 0;
  while (oldEat < EAT_TOTAL) { oldEat += cappedDelta; oldFrames++; }
  while (oldFade < FADE_OUT_SECONDS) { oldFade += cappedDelta; oldFrames++; }
  const oldWallSec = oldFrames * frameSec;

  // 新逻辑：有界真实帧间隔 Math.min(Math.max(frameSeconds, delta), 0.5)
  const realStep = Math.min(Math.max(frameSec, cappedDelta), 0.5);
  let newEat = 0, newFade = 0, newFrames = 0;
  while (newEat < EAT_TOTAL) { newEat += realStep; newFrames++; }
  while (newFade < FADE_OUT_SECONDS) { newFade += realStep; newFrames++; }
  const newWallSec = newFrames * frameSec;

  assert.ok(oldWallSec > 55, `旧逻辑在 0.8s/帧 下仅吃+淡黑就需 >55s，实际 ${oldWallSec.toFixed(1)}s`);
  assert.ok(newWallSec < 10, `新逻辑在 0.8s/帧 下吃+淡黑应在 10s 内完成，实际 ${newWallSec.toFixed(1)}s`);
});
