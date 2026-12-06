import { Scene } from 'three';
import { disposeScene } from '../act-manager.js';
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
  const { player, renderer, reducedMotion } = context;
  const scene = new Scene();
  scene.name = '江南园林';
  const cameraObstacles = [];
  const obstacles = [];
  const surfaces = createGardenStoneMaterials(renderer);
  const terrain = createGardenTerrain(scene, {
    cameraObstacles, obstacles, surfaces, camera:player.camera, reducedMotion,
    lowDetail: matchMedia('(pointer: coarse)').matches || renderer.domElement.clientWidth < 720,
  });
  const { pond } = terrain;
  const lighting = createGardenLight(scene, { reducedMotion });
  const createWater = (target, options) => createGardenWater(target, { renderer, ...options });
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

  let dressed = false;
  let renderReady = false;
  let textureUploads;
  let nextTexture = 0;
  Promise.allSettled([buildings.ready,vegetation.ready,exit.ready]).then(results => {
    for (const result of results) if (result.status === 'rejected') console.error('园林资源加载失败',result.reason);
    dressed = true;
  });

  return {
    scene,
    look: lighting.look,
    get renderReady() { return renderReady; },
    prepareRender() {
      if (renderReady) return true;
      if (!dressed || !fox.root.children.length) return false;
      if (!textureUploads) {
        const textures = new Set();
        const collect = (value) => {
          if (value?.isTexture && value.image && !value.isRenderTargetTexture) textures.add(value);
        };
        scene.traverse(object => {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (!material) continue;
            for (const property of Object.values(material)) collect(property);
            for (const uniform of Object.values(material.uniforms ?? {})) collect(uniform.value);
          }
        });
        textureUploads = [...textures];
      }
      // Split the initial GPU uploads over black-screen frames before the fade-in.
      const frameStart = performance.now();
      while (nextTexture < textureUploads.length) {
        renderer.initTexture(textureUploads[nextTexture++]);
        if (performance.now() - frameStart >= 3) return false;
      }
      renderReady = true;
      textureUploads = undefined;
      return true;
    },
    interactions: exit.interactions,
    enter() {
      player.place({ actor: fox.root, ground, obstacles: cameraObstacles,
        groundFollow: .1, x: 9, z: 21.8, heading: 0, yaw: 0, pitch: .20,
        height: .71, distance: 3.05, side: -.32, lead: .48,
        walkSpeed: FOX_WALK_SPEED, sprintMultiplier: 1, curvedSteering: true });
    },
    canMove: () => dressed && fox.root.children.length > 0 && !exit.busy,
    constrain(position,previous) {
      const threshold = GARDEN_EXIT_Z + .36;
      if (previous.z < threshold || (position.z < threshold &&
          Math.abs(position.x-GARDEN_EXIT_X) <= .95 && Math.abs(previous.x-GARDEN_EXIT_X) <= .95)) {
        exit.constrain(position,previous);
        return;
      }
      terrain.constrain(position,previous);
    },
    update(delta,active) {
      buildings.update(delta);
      terrain.update(delta);
      vegetation.update(delta);
      lighting.update(delta);
      rain.update(delta);
      water.update(delta);
      lotus.update(delta);
      const acting = exit.update(delta,active);
      fox.update({ delta: Math.min(delta, .05), speed: acting?.speed ?? player.speed, eatPose: acting?.eatPose });
    },
    dispose() {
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
