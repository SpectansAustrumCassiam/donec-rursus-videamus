import * as T from 'three';
import { Tree } from './ez-tree/tree.js';
import { loadPreset } from './ez-tree/presets/index.js';
import { createBamboo } from './long-wind/world/bamboo.js';
import { G } from './long-wind/core/globals.js';
import { updateWind } from './long-wind/core/wind.js';
import { randomSource } from './garden-geometry.js';
import { createAsyncLoad, fetchTexture } from './source-gltf.js';

const specimenTrees = [
  [3.7,19.9,6.8], [14.25,19.9,6.3], [1,24.8,5.75], [17.5,23.7,7.2], [23.5,20.1,6.65],
  [-7.24,19.45,5.3], [-18.6,20.1,5.8], [-22.8,16.95,6.8], [-25.9,12.9,6.3],
  [-24.4,3.2,6.9], [-25.2,-3.65,7.1], [-26.4,-10.7,6], [-18.7,-15.74,6.4], [-16.7,-18.58,6],
  [-6.8,-16.55,5.9], [3.72,-24.9,6.9], [5.9,-24.4,7.4], [14.2,-23.8,6.6],
  [18.3,-25,6.3], [22.3,-16.8,5.95], [29,-22.5,6.05], [25,2.7,6.2], [29.95,11.13,6.3],
];
const outerBeds = [
  [-48,32,13,8],[-56,15,8,7],[-46,-6,7,5],[-57,-35,9,6],[-31,-44,11,4],[-11,-45,12,4],
  [15,-37,7,7],[32,-42,10,5],[54,-39,9,7],[58,-22,6,8],[54,-6,9,7],[56,14,8,8],
  [52,35,10,8],[30,42,12,5],[8,42,8,4],[-14,44,15,3.8],
];

async function treeTextures(renderer, isRetry = false) {
  const path = import.meta.env.BASE_URL + 'textures/ez-tree/';
  const files = ['oak.png','ash.png','bark-color.jpg','bark-normal.jpg','bark-roughness.jpg'];
  const results = await Promise.allSettled(files.map(file => fetchTexture(path + file, `园林植被贴图(${file})`, { refresh: isRetry })));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) {
    for (const result of results) if (result.status === 'fulfilled') result.value.dispose();
    throw failed.reason;
  }
  const maps = results.map(result => result.value);
  for (const [index, texture] of maps.entries()) {
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (index <= 2) texture.colorSpace = T.SRGBColorSpace;
    texture.needsUpdate = true;
  }
  return maps;
}

function plantTrees(root, maps, { ground, pond, obstacles, pathClearance }) {
  const random = randomSource(241223);
  const types = ['Oak Medium','Ash Medium','Oak Medium','Ash Medium','Bush 1','Bush 2'];
  const recipes = types.map((name, index) => {
    const asset = new Tree();
    const shrub = index >= 4;
    asset.options.copy(loadPreset(name));
    const o = asset.options;
    o.seed = 412 + index * 239;
    o.bark.flatShading = false;
    o.bark.maps = { color: maps[2], normal: maps[3], roughness: maps[4] };
    o.bark.textured = true;
    o.bark.tint = 0x97a097;
    o.leaves.map = maps[index % 2];
    o.leaves.tint = index % 2 ? 0x799269 : 0x72885e;
    o.leaves.alphaTest = .49;
    if (!shrub) {
      o.branch.children[0] = Math.min(6,o.branch.children[0]);
      o.branch.children[1] = Math.min(5,o.branch.children[1]);
      o.branch.children[2] = Math.min(4,o.branch.children[2]);
    }
    asset.generate();
    const bounds = new T.Box3().setFromObject(asset);
    const height = bounds.max.y - bounds.min.y;
    asset.branchesMesh.material.roughness = .72;
    asset.leavesMesh.material.roughness = .57;
    return { asset, height, y:bounds.min.y, plants: [] };
  });

  function plant(x,z,height,index) {
    const isShrub = index >= 4;
    if (pond.contains(x,z) || pathClearance(x,z) < (isShrub ? .35 : .68)) return;
    if (Math.abs(x-9)<1.6 && (Math.abs(z+50)<3 || Math.abs(z-22.8)<2.6)) return;
    if (Math.hypot(x-8,z+16.8)<1.8) return;
    if (x>25.2 && x<43.5 && z>-17.2 && z<-5.2) return;
    const recipe = recipes[index], scale = height / recipe.height;
    const spread = scale * (isShrub ? 1.09 : 1.12 + random() * .21);
    recipe.plants.push({ x,z,y:ground(x,z)-recipe.y*scale-(isShrub?.07:.12), scale,spread,yaw:random()*Math.PI*2 });
    if (!isShrub) obstacles.push({x,z,radius:Math.max(.16,height*.042)});
    else if (height > .58) obstacles.push({x,z,radius:height*.30});
  }

  specimenTrees.forEach(([x,z,h],i) => plant(x,z,h,i%4));
  for (const [cx,cz,rx,rz] of outerBeds) {
    for (let i=0; i<7; i++) {
      const angle = i*2.39996 + cx, r = Math.sqrt((i+.5)/7);
      plant(cx+rx*r*Math.cos(angle),cz+rz*r*Math.sin(angle),4.2+2.25*random(),i%4);
    }
  }

  for (let i=0;i<136;i++) {
    const a = i / 136 * 2 * Math.PI;
    const [x,z] = pond.shorePoint(a,.97+random()*.8);
    if (Math.abs(x+12)<2.7 && z>9 || Math.abs(x+11)<3.8 && z<-9) continue;
    if ((i%5)>1) plant(x,z,.22+random()*.61,4+i%2);
  }
  for (const [cx,cz,rx,rz] of [[4.72,20,2.1,2.8],[13.1,20,2,3],[-17,16.3,3.1,2.6],
    [-25.4,8.2,2.1,5.7],[4,-16.1,2.3,2.2],[13.8,-16.8,4.1,1.65],[24.8,9.2,1.5,5.5],
    [1.85,25.5,2.55,2.10],[13.75,24.74,1.55,2.46],[9.8,-45,3.7,2.1]]) {
    for (let i=0;i<10;i++) {
      const angle=i*2.39996, r=Math.sqrt((i+.4)/10);
      plant(cx+rx*r*Math.cos(angle),cz+rz*r*Math.sin(angle),.39+random()*.62,4+i%2);
    }
  }

  const transform = new T.Object3D();
  for (const { asset, plants } of recipes) for (const source of [asset.branchesMesh,asset.leavesMesh]) {
    const batch = new T.InstancedMesh(source.geometry,source.material,plants.length);
    batch.name = plants === recipes[4].plants || plants === recipes[5].plants ? '沿石径的真实叶片灌木' : '园林香樟形阔叶树';
    batch.castShadow = true;
    batch.receiveShadow = true;
    for (const [i, spot] of plants.entries()) {
      transform.position.set(spot.x,spot.y,spot.z);
      transform.rotation.y = spot.yaw;
      transform.scale.set(spot.spread,spot.scale,spot.spread);
      transform.updateMatrix();
      batch.setMatrixAt(i,transform.matrix);
    }
    batch.computeBoundingSphere();
    root.add(batch);
  }
  return recipes.map(r => r.asset);
}

export function createGardenVegetation(scene, { ground, pond, obstacles, player, renderer, pathClearance, reducedMotion }) {
  const trees = new T.Group();
  trees.name = '真枝叶 · EZ-Tree';
  scene.add(trees);
  let templates = [], grove, disposed = false, clock = 0;
  const focus = new T.Vector3();
  const bambooApp = { scene, camera:player.camera, add() {}, world: { heightAt:ground } };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const load = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const [maps, nextGrove] = await Promise.all([
      treeTextures(renderer, isRetry),
      createBamboo(bambooApp, {
        center:{x:34,z:-11}, clearR:-4, inner:-3, outer:12.5, pathClear:1.03,
        path(x,z) {
          if (x<29.1 || x>42.2 || z<-17.05 || z>-5.15) return 0;
          return Math.abs(z+11);
        },
        density:5.4, height:[4.8,8.3], seed:183,
        focus:() => focus.set(player.position.x,player.position.y + .36,player.position.z),
      }),
    ]);
    if (disposed || isCancelled()) {
      maps.forEach(map => map.dispose());
      nextGrove.dispose();
      return;
    }
    trees.clear();
    templates = plantTrees(trees, maps, { ground, pond, obstacles, pathClearance });
    grove?.dispose();
    grove = nextGrove;
    grove.root.name = '雨中毛竹 · Long Wind';
    grove.setWindResponse(reducedMotion ? .27 : .70);
    obstacles.push(...grove.colliders.map(({x,z,r}) => ({x,z,radius:r})));
    for (const {texture} of Object.values(grove.atlases)) texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    trees.updateMatrixWorld(true);
    resolveReady();
  }, { label: '园林植被' });
  G.uFogParams.value.set(0,.07,0,0);
  G.uRain.value = .30;
  G.uWet.value = .81;
  G.uStorm.value = .27;
  G.uSunCol.value.setRGB(.38,.45,.51);
  G.uSunDir.value.set(.43,.41,.73).normalize();

  return {
    ready, load,
    update(delta) {
      clock += delta * (reducedMotion ? .45 : 1);
      templates.forEach(tree => tree.update(clock));
      G.uTime.value = clock;
      G.uCamPos.value.copy(player.camera.position);
      updateWind(delta);
      grove?.lateUpdate();
    },
    dispose() { disposed = true; load.cancel(); grove?.dispose(); },
  };
}
