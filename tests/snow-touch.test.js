import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { InteractionTargeting } from '../src/interaction-targeting.js';

test('snow touch focus works off-centre but never through solid scenery or outside the camera view', () => {
  const targeting = new InteractionTargeting();
  const camera = new PerspectiveCamera(50, 1, .04, 10);
  camera.updateMatrixWorld();
  const focus = new Vector3(.51, 0, -2);
  assert.equal(targeting.inView(camera, { focus }), false);
  assert.equal(targeting.inView(camera, { focus, wideTouchFocus: true }), true);
  const wall = new Mesh(new BoxGeometry(2, 1, .1));
  wall.position.z = -1;
  wall.updateMatrixWorld();
  assert.equal(targeting.inView(camera, { focus, blockers: [wall], wideTouchFocus: true }), false);
  assert.equal(targeting.inView(camera, { focus: new Vector3(1.5, 0, -2), wideTouchFocus: true }), false);
});
