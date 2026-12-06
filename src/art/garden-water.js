import * as T from 'three';
import { depthMaterialFor, phys, std } from './golden-temple/core/materials.js';
import { rng } from './golden-temple/core/rng.js';
import { buildWater, pondUniforms } from './golden-temple/world/pond-water.js';
import { planLotus, buildLotus } from './golden-temple/world/pond-lotus.js';
import { sdPoly } from './golden-temple/world/pond-util.js';
import { GARDEN_EXIT_X, GARDEN_EXIT_Z } from './garden-exit.js';

// Scene adapter for Leon Lin's MIT Golden Temple pond. Its original lotus
// geometry, bead materials, layout rules, water shading and mirror camera
// remain in the vendored files. Only the site and weather here differ.
const surfacesByScene = new WeakMap();
const MAIN_BRIDGE = [[-12, 16], [-12, 7], [-17, 7], [-17, -4], [-11, -4], [-11, -19.8]];

function bridgeClearance(x, z, route) {
  let closest = Infinity;
  for (let i = 1; i < route.length; i++) {
    const [ax, az] = route[i - 1], [bx, bz] = route[i];
    const dx = bx - ax, dz = bz - az;
    const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    closest = Math.min(closest, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return closest - 1.27;
}

function getContext(scene, renderer) {
  let waterMeshes = surfacesByScene.get(scene);
  if (!waterMeshes) surfacesByScene.set(scene, waterMeshes = new Set());
  return {
    waterMeshes, renderer, quality: 'final', mat: { depthMaterialFor, phys, std }, rng,
    sunDir: new T.Vector3(.46, .37, .8).normalize(),
  };
}

function makeSite(pond, flow) {
  const outline = pond.outline;
  const xs = outline.map(([x]) => x), zs = outline.map(([,z]) => z);
  const minX = Math.min(...xs) - .5, minZ = Math.min(...zs) - .5;
  const maxX = Math.max(...xs) + .5, maxZ = Math.max(...zs) + .5;
  const RES = .25, nx = Math.ceil((maxX-minX) / RES) + 1, nz = Math.ceil((maxZ-minZ) / RES) + 1;
  const data = new Uint8Array(nx * nz * 4);
  const mapTex = new T.DataTexture(data, nx, nz, T.RGBAFormat);
  mapTex.minFilter = mapTex.magFilter = T.LinearFilter;
  const sd = (x, z) => sdPoly(x, z, outline);
  const site = {
    outline, sd, flow, waterY: pond.waterY, mapTex, RES, nx, nz,
    rect: { minX, minZ, maxX, maxZ, sx: (nx - 1) * RES, sz: (nz - 1) * RES },
    lotusGrid: new Float32Array(nx * nz), rings: Array.from({ length: 8 }, () => [0, 0, 0, 0]),
    L: { bridge: { south: [150, 0, 150], north: [150, 0, 160], width: 0 } },
    colonies: [
      {x: -17.2,z: -8.05,rx: 2.25,rz: 1.9,d: .68},
      {x: -20.0,z: 3.65,rx: 1.30,rz: 2.9,d: .68},
      {x: -5.7,z: 10.2,rx: 2.6,rz: 1.64,d: .77},
      {x: 6.7,z: 10.4,rx: 2.65,rz: 2.5,d: .78},
      {x: 8.6,z: -11.05,rx: 2.85,rz: 1.25,d: .76},
      {x: 18.05,z: -5.3,rx: 1.94,rz: 2.9,d: .61},
      {x: 19.3,z: .9,rx: 1.68,rz: 2.2,d: .62},
    ],
    lilyPatches: [
      {x: -8.2,z: 7.5,rx: 1.9,rz: 1.4,d: .69},
      {x: 1.9,z: -10.4,rx: 2.15,rz: 1.3,d: .63},
      {x: 12.4,z: 8.95,rx: 2.3,rz: 1.12,d: .68},
      {x: 16,z: 6.4,rx: 2.1,rz: 1.54,d: .66},
    ],
    camPaths: [
      {kind: 'flower', shot: 1,
        pts: [{pos: [4.7, .85, 12.45],look: [4.7, .24, 10.78],focal: 55},
          {pos: [2.35, 1.16, 13.0],look: [5.5, .23, 10.6],focal: 38}],
        hero: {cam: [4.7, .85, 12.45],at: [4.7, .24, 10.78],dir: [0,0,-1],size:1.21,open:.95}},
      {kind: 'pad', shot: 2,
        pts: [{pos: [17.5, .42, 4],look: [18, -.23, 2.4],focal: 35},
          {pos: [19.9, .47, 4.7],look: [18, -.23, 2.4],focal: 35}],
        hero: {at: [18.0, pond.waterY, 2.4],dir: [-.15,0,-1]}},
    ],
  };
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const dd = sd(minX + x * RES, minZ + z * RES);
    const depth = T.MathUtils.lerp(.015, flow ? 1.6 : 1.25, T.MathUtils.smoothstep(dd, 0, flow ? 2.5 : 3.8));
    const i = (z * nx + x) * 4;
    data[i] = Math.round(depth * 127.5);
    data[i + 1] = Math.round(T.MathUtils.clamp((dd + 2) / 8, 0, 1) * 255);
    data[i + 3] = 255;
  }
  mapTex.needsUpdate = true;
  return site;
}

export function createGardenWater(scene, { pond, renderer, reducedMotion = false, flow = 0 }) {
  const site = makeSite(pond, flow);
  const ctx = getContext(scene, renderer);
  // Restore original reflection resolution & MSAA (2x). Keep the full ±5m
  // overlap near the moon gate arch so passing/orbiting never flashes, while
  // skipping the hidden mirror behind the solid enclosure wall away from the arch.
  ctx.reflection = {
    scale: flow ? .50 : .58,
    maxSide: flow ? 1024 : 1344,
    samples: 2,
    canSee: (eye) => {
      const margin = Math.abs(eye.x - GARDEN_EXIT_X) < 12 ? 5 : 0.5;
      return flow ? eye.z < GARDEN_EXIT_Z + margin : eye.z > GARDEN_EXIT_Z - margin;
    },
  };
  site.mapTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const U = Object.assign(pondUniforms(site), {
    uTime: { value: 0 },
    uWindDir: { value: new T.Vector2(.53, .21).normalize() },
    uWindStrength: { value: reducedMotion ? .21 : .43 },
    uWind: { value: new T.Vector3(.53, 0, .21) },
    uRainRipple: { value: reducedMotion ? .009 : .012 },
    uRippleScale: { value: 2.9 }, uRippleSpeed: { value: 1.3 },
    uRippleDensity: { value: reducedMotion ? .23 : .36 },
    uSunDir: { value: ctx.sunDir },
    uSunColor: { value: new T.Vector3(.48, .56, .66) },
  });
  const directional = scene.getObjectByProperty('isDirectionalLight', true);
  if (directional) U.uSunDir.value.subVectors(directional.position, directional.target.position).normalize();
  const { mesh, reflRT, material } = buildWater(ctx, site, U);
  mesh.name = flow ? '雨中河流' : '雨中荷塘';
  ctx.waterMeshes.add(mesh);
  scene.add(mesh);
  return {
    site, U, ctx, mesh, reflection: reflRT,
    update(delta) { U.uTime.value += delta * (reducedMotion ? .71 : 1); },
    dispose() {
      mesh.removeFromParent();
      ctx.waterMeshes.delete(mesh);
      mesh.geometry.dispose();
      material.dispose();
      site.mapTex.dispose();
      reflRT.dispose();
    },
  };
}

export function createGardenLotus(scene, { water, bridge = MAIN_BRIDGE }) {
  const { site, ctx, U } = water;
  const lotusSite = {
    ...site,
    sd: (x, z) => Math.min(site.sd(x, z), bridgeClearance(x, z, bridge),
      Math.hypot(x - 17.5, z - 10.7) - 1.8),
  };
  const plan = planLotus(ctx, lotusSite);
  const { object } = buildLotus(ctx, lotusSite, U, plan);
  // Use the exact original leaf and flower material hooks, but no golden-hour leak.
  const depthMaterials = new Set();
  object.traverse(mesh => {
    const leak = mesh.material?.userData.patch?.uniforms?.uLeak;
    if (leak) leak.value.z = 0;
    if (mesh.customDepthMaterial) depthMaterials.add(mesh.customDepthMaterial);
  });
  for (const depth of depthMaterials) {
    const compile = depth.onBeforeCompile;
    depth.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      shader.uniforms.uTime = U.uTime;
      shader.uniforms.uWindDir = U.uWindDir;
      shader.uniforms.uWindStrength = U.uWindStrength;
    };
  }
  for (let i = 0; i < site.lotusGrid.length; i++) {
    site.mapTex.image.data[i * 4 + 2] = Math.round(T.MathUtils.clamp(site.lotusGrid[i], 0, 1) * 255);
  }
  site.mapTex.needsUpdate = true;
  object.name = 'Golden Temple · 真荷花与睡莲';
  scene.add(object);
  return {
    object, plan,
    update() {}, // the native lotus sway uses the water's shared U.uTime
    dispose() {
      object.removeFromParent();
      const resources = new Set();
      object.traverse(mesh => {
        if (!mesh.isMesh) return;
        resources.add(mesh.geometry);
        resources.add(mesh.material);
        if (mesh.customDepthMaterial) resources.add(mesh.customDepthMaterial);
        if (mesh.isInstancedMesh) resources.add(mesh);
      });
      for (const resource of resources) resource.dispose();
    },
  };
}
