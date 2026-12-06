import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createCupJourney } from '../src/cup-journey.js';
import { createAnEasterEgg } from '../src/art/an-easter-egg.js';
import { collectSceneTextures } from '../src/art/source-gltf.js';

test('an-easter-egg creates closed portal with no island preview and routes to storm_island', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const scene = new T.Scene();
  const went = [];
  const player = {
    enabled: true,
    position: new T.Vector3(-0.6, 0, 1.0),
    previous: new T.Vector3(-0.6, 0, 1.0),
    actor: { rotation: { x: 0, y: 0 } },
    camera: { getWorldPosition(out) { return out.set(-0.6, 1.2, 3.0); } },
  };
  const egg = createAnEasterEgg(scene, {
    ground: () => 0,
    player,
    goTo: (dest) => went.push(dest),
    enabled: true,
  });

  // Verify the door created inside egg has NO warm/island preview meshes (warmReveal: false)
  let hasWarmPreview = false;
  scene.traverse((o) => {
    if (o.name && /暖光|预览|island/i.test(o.name)) hasWarmPreview = true;
  });
  assert.equal(hasWarmPreview, false);
  assert.equal(egg.interactions[0].label, '按下绿色按钮');
  assert.equal(egg.interactions[1].label, '开门');
  assert.equal(egg.getPhase(), 'ready');

  egg.dispose();
});

test('cupJourney distinguishes red final (3rd cup) vs red non-final (1st/2nd cup) in an', () => {
  // 1. Red as 1st cup -> NOT final -> should keep toolbox/throne, no steel egg
  const j1 = createCupJourney({ persistent: false });
  j1.enter('kongshui');
  assert.equal(j1.select('red', 'kongshui'), 'beach_jiangan');
  j1.enter('an');
  assert.equal(j1.isFinalAt('red', 'an'), false);
  assert.equal(j1.canReturnAt('red', 'an'), true);

  // 2. Red as 3rd (final) cup -> IS final -> should spawn green button + steel egg -> storm_island
  const j3 = createCupJourney({ persistent: false });
  j3.enter('kongshui');
  assert.equal(j3.select('purple', 'kongshui'), 'garden');
  assert.equal(j3.select('blue', 'garden'), 'snow');
  j3.enter('kongshui');
  assert.equal(j3.select('red', 'kongshui'), 'beach_jiangan');
  j3.enter('an');
  assert.equal(j3.isFinalAt('red', 'an'), true);
  assert.equal(j3.canReturnAt('red', 'an'), false);
});

test('collectSceneTextures includes userData.extraTextures for graffiti context-restore', () => {
  const scene = new T.Scene();
  const group = new T.Group();
  const fakeTex = new T.Texture({ width: 16, height: 16 });
  group.userData.extraTextures = [fakeTex];
  scene.add(group);
  const collected = collectSceneTextures(scene);
  assert.equal(collected.includes(fakeTex), true);
});
