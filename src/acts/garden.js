import { Scene } from 'three';
import { disposeScene } from '../act-manager.js';
import { createRenderGate } from '../art/source-gltf.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { createGardenTerrain } from '../art/garden-terrain.js';
import { createGardenBuildings } from '../art/garden-buildings.js';
import { createGardenLight } from '../art/garden-light.js';
import { createGardenWater, createGardenLotus } from '../art/garden-water.js';
import { createGardenVegetation } from '../art/garden-vegetation.js';
import { createGardenRain } from '../art/garden-rain.js';
import { createGardenStoneMaterials } from '../art/garden-wet-stone.js';
import { createGardenExit, GARDEN_EXIT_X, GARDEN_EXIT_Z } from '../art/garden-exit.js';

export function createGarden(context) {
  const { player, hud, renderer, reducedMotion, handheld = false } = context;
  const scene = new Scene();
  scene.name = '江南园林';
  const cameraObstacles = [];
  const obstacles = [];
  const surfaces = createGardenStoneMaterials(renderer);
  const terrain = createGardenTerrain(scene, {
    cameraObstacles, obstacles, surfaces, camera:player.camera, reducedMotion,
    lowDetail: handheld || matchMedia('(pointer: coarse)').matches || renderer.domElement.clientWidth < 720,
  });
  const { pond } = terrain;
  const lighting = createGardenLight(scene, { reducedMotion });
  const createWater = (target, options) => createGardenWater(target, { renderer, handheld, ...options });
  const water = createWater(scene, { pond, reducedMotion });
  const lotus = createGardenLotus(scene, { pond, water, reducedMotion, bridge: terrain.bridge });
  const exit = createGardenExit(scene, context, {
    cameraObstacles, createWater, stoneMaterial:surfaces.main,
  });
  const ground = (x,z) => z < GARDEN_EXIT_Z ? exit.ground(x,z) : terrain.ground(x,z);
  const buildings = createGardenBuildings(scene, {
    cameraObstacles, obstacles, ground, pond, waterY: pond.waterY,
  });
  const vegetation = createGardenVegetation(scene, {
    player, renderer, ground, pond, obstacles, pathClearance:terrain.pathClearance, reducedMotion,
  });
  const rain = createGardenRain(scene, { player,renderer,ground,reducedMotion });
  const fox = createFoxModel(ground);
  fox.root.name = '狐狸';
  scene.add(fox.root);

  const prepareRender = createRenderGate({
    hud,
    scene,
    renderer,
    camera: player.camera,
    models: [
      { label: '狐狸', load: fox.load },
      { label: '园林建筑', load: buildings.load },
      { label: '园林植被', load: vegetation.load },
      { label: '园林出口', load: exit.load },
      ...surfaces.loads,
      ...exit.throneLoads,
    ],
    extraGpuTasks: exit.throneGpuTask ? [exit.throneGpuTask] : [],
  });

  return {
    scene,
    look: lighting.look,
    prepareRender,
    interactions: exit.interactions,
    enter() {
      player.place({ actor: fox.root, ground, obstacles: cameraObstacles,
        groundFollow: .1, x: 9, z: 21.8, heading: 0, yaw: 0, pitch: .20,
        height: .71, distance: 3.05, side: -.32, lead: .48,
        walkSpeed: FOX_WALK_SPEED, sprintMultiplier: 1, curvedSteering: true });
    },
    canMove: () => fox.load.ready && buildings.load.ready && vegetation.load.ready && exit.load.ready && !exit.busy,
    constrain(position,previous) {
      const threshold = GARDEN_EXIT_Z + .36;
      if (previous.z < threshold || (position.z < threshold &&
          Math.abs(position.x-GARDEN_EXIT_X) <= .95 && Math.abs(previous.x-GARDEN_EXIT_X) <= .95)) {
        exit.constrain(position,previous);
        return;
      }
      terrain.constrain(position,previous);
    },
    update(delta, active, frameSeconds = delta) {
      buildings.update(delta);
      terrain.update(delta);
      vegetation.update(delta);
      lighting.update(delta);
      rain.update(delta);
      water.update(delta);
      lotus.update(delta);
      const acting = exit.update(delta, active, frameSeconds);
      fox.update({ delta: Math.min(delta, .05), speed: acting?.speed ?? player.speed, eatPose: acting?.eatPose });
    },
    dispose() {
      fox.load.cancel?.();
      surfaces.cancel?.();
      hud?.setSceneLoading(null);
      buildings.dispose?.();
      vegetation.dispose();
      rain.dispose();
      lotus.dispose?.();
      exit.dispose();
      water.dispose();
      disposeScene(scene);
    },
  };
}
