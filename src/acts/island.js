import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createRenderGate, originalModels, preloadModel } from '../art/source-gltf.js';
import { createDoor } from '../art/door.js';
import { buildIsland } from '../art/island-world.js';
import { addIslandRocks } from '../art/island-rocks.js';
import { createIslandWalkingSurface } from '../art/island-walking-surface.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';

// 第一幕：第三人称跟随狐狸，沿石脊望向岛北的门。
export function createIsland({ player, goTo, reducedMotion, noise, hud, renderer }) {
  const scene = new T.Scene();
  const world = buildIsland(scene, noise, reducedMotion);
  const doorZ = -3.4;
  const door = createDoor(scene, 0, world.ground(0, doorZ), doorZ);
  const islandRocks = addIslandRocks(scene, world);
  const ground = createIslandWalkingSurface(scene, world);

  const fox = createFoxModel(ground);
  scene.add(fox.root);
  let wake = 0;
  let preloadedChengYe = false;
  return {
    scene,
    look: world.look,
    interactions: [{
      label: '开门', anchor: door.focusPoint, focus: door.focusPoint, blockers: [world.rocks],
      available: () => !door.opened,
      activate: () => door.open(),
    }],
    prepareRender: createRenderGate({
      hud,
      scene,
      renderer,
      camera: player.camera,
      models: [{ label: '狐狸', load: fox.load }, { label: '苔石', load: islandRocks.load }],
    }),
    enter() {
      player.place({ actor: fox.root, ground, groundFollow: .1, x: 0, z: 6, heading: -0.08, yaw: 0, pitch: .20,
        height: .71, distance: 3.05, side: -.32, lead: .48,
        walkSpeed: FOX_WALK_SPEED, sprintMultiplier: 1, curvedSteering: true });
    },
    canMove: () => wake >= 1,
    constrain(position, previous) {
      world.constrain(position, previous);
      door.constrain(position, previous);
    },
    update(delta, active, frameSeconds = delta) {
      const wakeStep = Math.min(Math.max(frameSeconds, delta), 0.5);
      world.update(delta);
      if (wake < 1) {
        if (active) wake = Math.min(1, wake + wakeStep / (reducedMotion ? 1.1 : 2.6));
        player.shot.distance = T.MathUtils.lerp(2.1, 3.05, T.MathUtils.smootherstep(wake, 0, 1));
        player.updateCamera(delta);
      }
      fox.update({ delta: Math.min(delta, .05), speed: player.speed });
      if (!active || wake < 1) return;
      if (!preloadedChengYe && Math.hypot(player.position.x, player.position.z - doorZ) < 5) {
        preloadedChengYe = true;
        preloadModel(originalModels.chengye);
      }
      door.update(delta);
      if (door.crossed(player.position, player.previous)) { goTo('beach'); return; }
      door.setHandleHint(!door.opened && door.within(player.position));
    },
    dispose() { fox.load.cancel?.(); islandRocks.cancel?.(); hud?.setSceneLoading(null); disposeScene(scene); },
  };
}
