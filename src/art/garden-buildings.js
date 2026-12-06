import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from '../act-manager.js';
import { createAsyncLoad, cullRigidMeshesAfterFirstDraw, fetchGltf, originalModels, withTimeout } from './source-gltf.js';

const PACK = 'imperial-garden/';
const FILES = {
  gate: 'chinese moon gate 3d model.glb',
  pavilion: 'chinese pavilion 3d model.glb',
  chandelier: 'chinese_chandelier_4k.gltf',
  moss: 'rock_moss_set_02.glb',
  stool: '石墩子.glb',
  maple: '红枫树.glb',
  boat: '木船.glb',
  straight: PACK + 'wall-straight.glb',
  corner: PACK + 'wall-corner.glb',
  bay: PACK + 'walkway-bay.glb',
  bend: PACK + 'walkway-corner.glb',
  bench: PACK + 'bench.glb',
  roof: PACK + 'roof-hip.glb',
};

const palette = {
  stone: '#8d9187', plaster: '#dfdfd1', lacquer: '#514237', timber: '#41392f',
  wood: '#605247', glaze: '#464f4c', bronze: '#676354',
};

function configureModel(model, packed, saturation = 1) {
  const applied = new Set();
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    for (const mat of [mesh.material].flat()) {
      if (applied.has(mat)) continue;
      applied.add(mat);
      mat.flatShading = false;
      if (packed && palette[mat.name]) {
        mat.color.set(palette[mat.name]);
      }
      if (saturation < 1) {
        mat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
            '#include <map_fragment>\n' +
            'float luma = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));\n' +
            'diffuseColor.rgb = mix(vec3(luma), diffuseColor.rgb, ' + saturation.toFixed(3) + ');');
        };
        mat.customProgramCacheKey = () => 'garden-saturation-' + saturation;
      }
    }
  });
}

function place(parent, model, name, x, y, z, scale = 1, yaw = 0) {
  const instance = model.clone();
  instance.name = name;
  instance.position.set(x, y, z);
  if (Array.isArray(scale)) instance.scale.set(...scale);
  else instance.scale.setScalar(scale);
  instance.rotation.y = yaw;
  parent.add(instance);
  return instance;
}

// Split repeated models by their original meshes so a long roof or bamboo bed is one call per material.
function instanceModel(parent, source, name, points) {
  source.updateMatrixWorld(true);
  const placed = new T.Object3D();
  const matrix = new T.Matrix4();
  source.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible) return;
    const batch = new T.InstancedMesh(mesh.geometry, mesh.material, points.length);
    batch.name = name;
    batch.castShadow = batch.receiveShadow = true;
    points.forEach(({ x, y, z, yaw = 0, scale = 1 }, i) => {
      placed.position.set(x, y, z);
      placed.rotation.set(0, yaw, 0);
      if (Array.isArray(scale)) placed.scale.set(...scale);
      else placed.scale.setScalar(scale);
      placed.updateMatrix();
      batch.setMatrixAt(i, matrix.multiplyMatrices(placed.matrix, mesh.matrixWorld));
    });
    batch.computeBoundingSphere();
    parent.add(batch);
  });
}


function openPavilionRear(model) {
  // The supplied mesh has an open front. Clear the rear balustrade only, between its posts.
  model.updateMatrixWorld(true);
  const vertex = new T.Vector3();
  const mean = new T.Vector3();
  model.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry.index) return;
    const geometry = mesh.geometry;
    const indices = geometry.index;
    const position = geometry.getAttribute('position');
    const kept = [];
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
      mean.set(0, 0, 0);
      for (const j of [a, b, c]) mean.add(vertex.fromBufferAttribute(position, j).applyMatrix4(mesh.matrixWorld));
      mean.multiplyScalar(1 / 3);
      const rearRail = mean.z < -.17 && Math.abs(mean.x) < .215 && mean.y > .108 && mean.y < .239;
      if (!rearRail) kept.push(a, b, c);
    }
    geometry.setIndex(kept);
  });
}

function meshHits(node, cameraObstacles) {
  node.traverse(mesh => { if (mesh.isMesh) cameraObstacles.push(mesh); });
}

function straightModules(out, ax, az, bx, bz, ground, width = 4) {
  const length = Math.hypot(bx - ax, bz - az);
  const count = Math.ceil(length / width);
  const yaw = Math.atan2(az - bz, bx - ax);
  for (let i = 0; i < count; i++) {
    const t = (i + .5) / count, x = T.MathUtils.lerp(ax, bx, t), z = T.MathUtils.lerp(az, bz, t);
    out.push({ x, z, y: Math.min(-.11, ground(x, z) - .12), yaw, scale: [length / count / 4, 1.09, 1] });
  }
}

function makeWalls(parent, models, ground) {
  const wall = [];
  straightModules(wall, -68, -50, 4.195, -50, ground);
  straightModules(wall, 13.805, -50, 68, -50, ground);
  straightModules(wall, -68, 50, 68, 50, ground);
  straightModules(wall, -70, -48, -70, 48, ground);
  straightModules(wall, 70, -48, 70, 48, ground);
  straightModules(wall, 1.7, 22.8, 4.195, 22.8, ground);
  straightModules(wall, 13.805, 22.8, 16.3, 22.8, ground);
  instanceModel(parent, models.straight, 'White plaster boundary and gate wings', wall);
  const corners = [[70, -50, 0], [-70, -50, Math.PI / 2], [-70, 50, Math.PI], [70, 50, -Math.PI / 2]];
  instanceModel(parent, models.corner, 'Capped boundary corners', corners.map(([x, z, yaw]) => ({
    x, z, yaw, y: Math.min(-.11, ground(x, z) - .12), scale: [1, .99, 1],
  })));
}

function makeGallery(parent, models, obstacles, cameraObstacles) {
  const bays = [];
  const halfWidth = 1.24;
  const run = (ax, az, bx, bz) => {
    const distance = Math.hypot(bx - ax, bz - az), n = Math.round(distance / 4);
    const vx = (bx - ax) / distance, vz = (bz - az) / distance;
    const yaw = Math.atan2(-vz, vx);
    const part = distance / n;
    for (let i = 0; i < n; i++) {
      const x = ax + (i + .5) * part * vx, z = az + (i + .5) * part * vz;
      bays.push({ x, z, y: -.38, yaw, scale: [part / 4, .91, 1] });
      bays.at(-1).y = -.38 * bays.at(-1).scale[1];
      for (const u of [-.45, .45]) for (const sign of [-1, 1]) {
        obstacles.push({ x: x + u * part * vx - sign * halfWidth * vz,
          z: z + u * part * vz + sign * halfWidth * vx, radius: .115 });
      }
    }
  };
  run(-7.75, -19.8, 25.5, -19.8);
  run(27, -18.3, 27, 21.0);
  instanceModel(parent, models.bay, 'North and east covered garden galleries', bays);
  const corner = place(parent, models.bend, 'Covered gallery turn', 27, -.38, -19.8, 1, 0);
  meshHits(corner, cameraObstacles);
}


function makeRocks(parent, models, ground, pond, obstacles, cameraObstacles) {
  const rockMeshes = models.moss.children.filter(node => node.isMesh);
  const rock = (x, y, z, size, yaw, index, collide = true) => {
    const source = rockMeshes[index % rockMeshes.length];
    const normalized = source.clone();
    const box = new T.Box3().setFromObject(normalized);
    const center = box.getCenter(new T.Vector3());
    normalized.position.sub(new T.Vector3(center.x, box.min.y, center.z));
    const holder = new T.Group();
    holder.add(normalized);
    const instance = place(parent, holder, 'Mossy limestone bank stone', x, y, z, size, yaw);
    if (collide) {
      const sx = Array.isArray(size) ? size[0] : size;
      const sz = Array.isArray(size) ? size[2] : size;
      const bounds = box.getSize(new T.Vector3());
      obstacles.push({ x, z, radius: Math.max(.12, .46 * Math.max(bounds.x * sx,bounds.z * sz)) });
      meshHits(instance, cameraObstacles);
    }
  };

  for (const [x, z, scale, yaw, i] of [
    [6.9, 23.8, 1.4, -.7, 0], [11.15, 23.3, 1.75, .7, 1],
    [6.73, 22.12, .95, 1.2, 2], [11.4, 22.1, .7, .3, 0],
    [13.9, -15.85, 2.2, .65, 1], [15.72, -15.4, 1.86, -.72, 2],
    [17.6, -15.45, 1.38, 1.73, 0], [16.7, -17, 1.28, 2.1, 2], [12.8, -16.23, .94, -.9, 1],
    [2.7, -15.45, 1.15, .8, 1], [5.7, -16.8, .87, .5, 0], [9.48, -16.4, 1.1, .8, 2],
    [-24.5, 7.3, 1.6, 1, 0], [-24.3, 6.2, .92, .35, 1], [25.1, 6.2, 1.04, .35, 2],
    [-28, -17.3, 1.08, 1.1, 1], [-32, -15, 1.4, 1.65, 0], [39.2, -17, 1.6, .74, 2],
  ]) rock(x, ground(x, z) - .04, z, scale, yaw, i);

  for (let i = 0; i < 44; i++) {
    const a = i * 2 * Math.PI / 44 + .04 * Math.sin(i * 7.52);
    const [x, z] = pond.shorePoint(a, .20 + .63 * (.5 + .5 * Math.sin(i * 5.62)));
    if (Math.abs(x + 11) < 2.4 && z < -10 || Math.abs(x + 12) < 2.15 && z > 10) continue;
    const scale = .34 + .58 * (.5 + .5 * Math.cos(i * 2.37));
    rock(x, -.28, z, [scale, scale * .75, scale], -a, i, false);
  }

  // Keep the existing rockery footprint; use its scanned moss limestone for the upright stone.
  const size = new T.Box3().setFromObject(rockMeshes[2]).getSize(new T.Vector3());
  rock(15.04, ground(15.04,-15.92) - .27, -15.92,
    [1.57/size.x,3.62/size.y,1.36/size.z], .1, 2);

  for (const [x, z, s] of [[13.15, -17.4, .78], [24, 2.6, .6], [-19, 15.8, .84], [3.6, -15.3, .56]]) {
    const piece = place(parent, models.stool, 'Carved stone stool', x, ground(x, z), z, s, x * 1.14);
    obstacles.push({ x, z, radius: s * .26 });
    meshHits(piece, cameraObstacles);
  }
}


function placeBoat(parent, models, waterY, pond, ground, obstacles) {
  const x = 17.5, z = 10.7;
  const boat = place(parent, models.boat, 'Moored wooden boat', x, waterY - .14, z, [2.65, 1.9, 3.5], 1.31);
  const [sx, sz] = pond.shorePoint(.62, .25);
  const post = place(parent, models.stool, 'Mooring stone', sx, ground(sx, sz) - .12, sz, .47, .8);
  obstacles.push({ x: sx, z: sz, radius: .23 });
  const ends = new T.Vector3(sx, post.position.y + .16, sz);
  const start = new T.Vector3(x + 1.45, waterY + .20, z + .39);
  const midpoint = start.clone().lerp(ends, .51);
  midpoint.y -= .09;
  const line = new T.CatmullRomCurve3([start, midpoint, ends]);
  const rope = new T.Mesh(new T.TubeGeometry(line, 15, .017, 5, false),
    new T.MeshStandardMaterial({ color: '#57584a', roughness: .98 }));
  rope.name = 'Mooring rope';
  parent.add(rope);
  return boat;
}

function lightPavilion(parent, model) {
  const top = new T.Box3().setFromObject(model).max.y;
  const shade = place(parent,model,'亮着的雕花灯罩',-11,3.72 - top,-13.76,1);
  shade.traverse(mesh => {
    if (!mesh.isMesh) return;
    const material = mesh.material;
    const compile = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material,shader,renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        #ifdef USE_MAP
          vec3 paper = texture2D(map, vMapUv).rgb;
          float transmission = smoothstep(.13,.51,dot(paper,vec3(.28,.55,.17)));
          totalEmissiveRadiance += vec3(1.32,.57,.15) * transmission;
        #endif
      `);
    };
    material.customProgramCacheKey = () => 'garden-lantern-lit-paper';
  });
}

export function createGardenBuildings(scene, { cameraObstacles, obstacles, ground, pond, waterY }) {
  const parent = new T.Group();
  parent.name = 'Suzhou garden models';
  const pool = new T.PointLight('#ffbd73',0,9,2);
  pool.name = '亭内暖灯';
  pool.position.set(-11,2.86,-13.76);
  parent.add(pool);
  scene.add(parent);
  let disposed = false;
  let time = 0, boat;

  const base = (import.meta.env?.BASE_URL ?? '/') + 'models/';
  const files = Object.entries(FILES);
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const load = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const results = await Promise.allSettled(files.map(([key, path]) => {
      if (path.endsWith('.gltf')) {
        const url = base + path.split('/').map(encodeURIComponent).join('/');
        const attemptToken = isRetry ? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : null;
        let stale = false;
        let gltfResult = null;
        const loadExternalGltf = new Promise((resolve, reject) => {
          let settled = false;
          const failedUrls = [];
          const manager = new T.LoadingManager();
          if (attemptToken) {
            manager.setURLModifier((resourceUrl) => {
              if (/^(?:data|blob):/i.test(resourceUrl)) return resourceUrl;
              const sep = resourceUrl.includes('?') ? '&' : '?';
              return `${resourceUrl}${sep}retry=${attemptToken}`;
            });
          }
          manager.onError = (badUrl) => { failedUrls.push(badUrl); };
          manager.onLoad = () => {
            if (settled || stale) {
              if (gltfResult?.scene) disposeScene(gltfResult.scene);
              gltfResult = null;
              return;
            }
            settled = true;
            if (failedUrls.length) {
              if (gltfResult?.scene) disposeScene(gltfResult.scene);
              gltfResult = null;
              reject(new Error(`吊灯外部资源加载失败: ${failedUrls.join(', ')}`));
            } else if (gltfResult) {
              resolve(gltfResult);
            } else {
              reject(new Error('吊灯模型未返回结果'));
            }
          };
          const loader = new GLTFLoader(manager);
          loader.load(
            url,
            (gltf) => {
              if (settled || stale || disposed || isCancelled()) {
                disposeScene(gltf.scene);
                return;
              }
              gltfResult = gltf;
            },
            undefined,
            (err) => {
              if (settled || stale) return;
              settled = true;
              reject(err instanceof Error ? err : new Error('吊灯模型加载失败'));
            },
          );
        });
        return withTimeout(loadExternalGltf, '园林吊灯').catch((error) => {
          stale = true;
          if (gltfResult?.scene) disposeScene(gltfResult.scene);
          gltfResult = null;
          throw error;
        });
      }
      const asset = key === 'maple'
        ? { ...originalModels.potatoTree, label: '园林红枫' }
        : { original: path, label: '园林建筑' };
      return fetchGltf(asset, { refresh: isRetry, loader: new GLTFLoader() });
    }));
    if (disposed || isCancelled() || results.some(result => result.status === 'rejected')) {
      const unused = new T.Group();
      for (const result of results) if (result.status === 'fulfilled') unused.add(result.value.scene);
      disposeScene(unused);
      if (!disposed && !isCancelled()) throw new Error('Garden model unavailable: ' + files.filter((_, i) =>
        results[i].status === 'rejected').map(([, file]) => file).join(', '));
      return;
    }
    const models = Object.fromEntries(results.map((result, i) => {
      const [key, path] = files[i];
      const saturation = { pavilion: .40, gate: .46, chandelier: .13, boat: .59, stool: .62 }[key] ?? 1;
      const model = result.value.scene;
      configureModel(model, path.startsWith(PACK), saturation);
      return [key, model];
    }));

    const gate = place(parent, models.gate, 'Entrance moon gate', 9, -.085, 22.8, [10, 5.6, 5]);
    meshHits(gate, cameraObstacles);
    makeWalls(parent, models, ground);
    makeGallery(parent, models, obstacles, cameraObstacles);

    openPavilionRear(models.pavilion);
    models.pavilion.traverse(o => {
      if (o.isMesh) for (const material of [o.material].flat()) material.roughness = Math.min(.49,material.roughness);
    });
    const scale = [8.5, 7, 9.15];
    const pavilion = place(parent, models.pavilion, 'Pond pavilion', -11, -.711, -13.94, scale);
    meshHits(pavilion, cameraObstacles);
    const gateScreen = place(parent, models.gate, 'Round opening under the waterside roof',
      -11, -.067, -15.82, [6.0, 4.42, 2.25]);
    meshHits(gateScreen, cameraObstacles);
    for (const ox of [-1.95, 1.95]) for (const oz of [-1.64, 1.94]) {
      obstacles.push({ x: -11 + ox, z: -13.94 + oz, radius: .23 });
    }
    for (const dx of [-2.41, -1.83, -1.25, 1.25, 1.83, 2.41]) {
      obstacles.push({ x: -11 + dx, z: -15.82, radius: .30 });
    }
    lightPavilion(parent, models.chandelier);
    pool.intensity = 31;
    const hanger = new T.Mesh(new T.CylinderGeometry(.021, .021, 1.06, 8),
      new T.MeshStandardMaterial({ color: '#4f4c3c', metalness: .47, roughness: .71 }));
    hanger.name = 'Pavilion lantern suspension';
    hanger.position.set(-11, 4.25, -13.76);
    hanger.castShadow = true;
    parent.add(hanger);

    // Two shallow wall courts borrow silhouettes beyond the pond pavilion.
    for (const [x, z, yaw, size] of [[-32, -26, .38, 5.0], [40, -30, -.22, 5.6], [-38, 22, .03, 4.8]]) {
      const sidePavilion = place(parent, models.pavilion, 'Small garden shelter',
        x, ground(x, z) - size * .105, z, [size, size, size], yaw);
      meshHits(sidePavilion, cameraObstacles);
      obstacles.push({ x, z, radius: 1.2 });
    }
    place(parent, models.roof, 'Gallery raised entry canopy', 27, 3.52, 19.53, [.75, .75, .82], Math.PI / 2);
    for (const [x, z, yaw] of [[28.5, 14, Math.PI / 2], [33.7, -14.8, .08], [-23.5, -13.85, 0], [-12, 18.18, .12]]) {
      place(parent, models.bench, 'Weathered garden bench', x, ground(x, z), z, 1, yaw);
      obstacles.push({ x, z, radius: .41 });
    }

    const maple = place(parent, models.maple, 'The garden’s only red maple', 8, ground(8, -16.8) - .055, -16.8, [7.7, 7.85, 7.7], .24);
    obstacles.push({ x: 8, z: -16.8, radius: .53 });
    makeRocks(parent, models, ground, pond, obstacles, cameraObstacles);
    boat = placeBoat(parent, models, waterY, pond, ground, obstacles);
    cullRigidMeshesAfterFirstDraw(parent);
    parent.updateMatrixWorld(true);
    resolveReady({ gate, pavilion, maple });
  }, { label: '园林建筑' });

  return {
    ready,
    load,
    update(delta) {
      if (!boat) return;
      time += delta;
      boat.position.y = waterY - .14 + .016 * Math.sin(time * .81);
      boat.rotation.z = .011 * Math.sin(time * .71 + .18);
    },
    dispose() { disposed = true; load.cancel(); },
  };
}
