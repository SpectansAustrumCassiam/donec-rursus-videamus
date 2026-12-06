import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createAsyncLoad, fetchGltf, originalModels, withTimeout } from './source-gltf.js';
import { makeWinterMapleRoots } from './winter-maple-roots.js';

const MAPLE_X = 3.25;
const MAPLE_Z = -1.8;
const MAPLE_HEIGHT = 8.45;
const tau = Math.PI * 2;

function makeRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function imagePixels(texture) {
  const image = texture.image;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  return (u, v) => {
    const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
    const fromTop = texture.flipY ? 1 - v : v;
    const y = Math.min(height - 1, Math.max(0, Math.floor(fromTop * height)));
    const offset = 4 * (y * width + x);
    return data[offset] > 30 && data[offset] - data[offset + 1] > 21
      && data[offset] - data[offset + 2] > 22 && data[offset] > data[offset + 1] * 1.32;
  };
}

function splitByBakedAlbedo(geometry, isLeaf) {
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const index = geometry.index;
  const wood = [], leaves = [];
  for (let offset = 0; offset < index.count; offset += 3) {
    const a = index.getX(offset), b = index.getX(offset + 1), c = index.getX(offset + 2);
    const height = (positions.getY(a) + positions.getY(b) + positions.getY(c)) / 3;
    const x = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3;
    const y = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
    if (height > .16 && isLeaf(x, y)) leaves.push(a, b, c);
    else wood.push(a, b, c);
  }
  return { wood, leaves };
}

function bendTree(geometry) {
  const position = geometry.attributes.position;
  const scale = MAPLE_HEIGHT / .8477358;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) + .016, y = position.getY(i), z = position.getZ(i) - .041;
    const angle = -.52 + .46 * T.MathUtils.smoothstep(y, .11, .77);
    const s = Math.sin(angle), c = Math.cos(angle);
    const lift = T.MathUtils.smoothstep(y, .02, .68);
    const crook = Math.sin(lift * tau * 1.25) * .052;
    const lean = -.124 * lift + crook;
    const wx = (x * c - z * s + lean) * scale;
    const wz = (x * s + z * c - .079 * lift + .049 * Math.sin(lift * Math.PI)) * scale;
    const radius = Math.hypot(wx, wz);
    // Preserve the original buttress at the base; pull its broad baked shards
    // in under the trunk and let individually modeled roots continue into snow.
    const base = (1 - T.MathUtils.smoothstep(y, .035, .11)) *
      T.MathUtils.smoothstep(radius, .57, 1.45);
    const narrowed = 1 - .69 * base;
    position.setXYZ(i, wx * narrowed,
      y * scale - Math.max(0, -x) * lift * .27 - .095 * base, wz * narrowed);
  }
  position.needsUpdate = true;
}

function winterBark(source = null) {
  const roots = source === null;
  const bark = new T.MeshStandardMaterial({
    map: source?.map,
    normalMap: source?.normalMap,
    normalScale: new T.Vector2(.73, .73),
    color: roots ? '#615e58' : '#c1b8ad',
    roughness: .91,
    metalness: 0,
    side: T.DoubleSide,
    vertexColors: roots,
  });
  bark.customProgramCacheKey = () => roots ? 'winter-hero-maple-roots' : 'winter-hero-maple-bark';
  bark.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 vBarkPosition, vBarkNormal; varying vec2 vBarkUv;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>', `
      #include <worldpos_vertex>
      vBarkPosition = (modelMatrix * vec4(transformed, 1.)).xyz;
      vBarkNormal = normalize(mat3(modelMatrix) * objectNormal);
      vBarkUv = uv;
    `);
    shader.fragmentShader = `
      varying vec3 vBarkPosition, vBarkNormal;
      varying vec2 vBarkUv;
      float barkHash(vec3 p) {
        p = fract(p * .3183099 + vec3(.1,.23,.47)) * 17.;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float barkNoise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f*f*(3.-2.*f);
        return mix(
          mix(mix(barkHash(i),barkHash(i+vec3(1,0,0)),f.x),
              mix(barkHash(i+vec3(0,1,0)),barkHash(i+vec3(1,1,0)),f.x),f.y),
          mix(mix(barkHash(i+vec3(0,0,1)),barkHash(i+vec3(1,0,1)),f.x),
              mix(barkHash(i+vec3(0,1,1)),barkHash(i+1.),f.x),f.y),f.z);
      }
    ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      float drift = barkNoise(vBarkPosition * 4.5) * .73 + barkNoise(vBarkPosition * 15.) * .27;
      float settled = smoothstep(.30, .73, normalize(vBarkNormal).y + (drift-.5)*.30);
      ${roots ? 'settled *= .30;' : ''}
      vec3 grainPoint = ${roots
        ? 'vec3(cos(vBarkUv.x*6.2831853)*9., vBarkUv.y*3.7, sin(vBarkUv.x*6.2831853)*9.)'
        : 'vBarkPosition * vec3(24.,3.1,24.)'};
      float warp = barkNoise(grainPoint*.63 + vec3(4.1,1.3,0.));
      float grain = barkNoise(grainPoint + vec3(warp*2.3,0.,warp*1.27));
      float fissure = smoothstep(.13,.42,abs(grain-.5)*2.);
      float barkHeight = .0058 * fissure * (1.-settled);
      float grey = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
      diffuseColor.rgb = mix(diffuseColor.rgb * .66, vec3(grey) * vec3(.94,.97,1.), .38);
      diffuseColor.rgb *= .50 + .58*fissure + .22*warp;
      vec3 snowColor = vec3(.78,.84,.90) * (.88 + .12 * drift);
      diffuseColor.rgb = mix(diffuseColor.rgb, snowColor, settled);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec3 barkDX = dFdx(-vViewPosition);
      vec3 barkDY = dFdy(-vViewPosition);
      vec3 barkU = cross(barkDY, normal);
      vec3 barkV = cross(normal, barkDX);
      float barkOrientation = dot(barkDX, barkU);
      vec3 barkGradient = sign(barkOrientation) *
        (dFdx(barkHeight) * barkU + dFdy(barkHeight) * barkV);
      normal = normalize(max(abs(barkOrientation), .00000001) * normal - barkGradient);
    `);
  };
  return bark;
}

function makeLeafCloud(geometry, triangles, atlas) {
  const position = geometry.attributes.position;
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  const ab = new T.Vector3(), ac = new T.Vector3();
  const areaTotals = [];
  let totalArea = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    a.fromBufferAttribute(position, triangles[i]);
    b.fromBufferAttribute(position, triangles[i + 1]);
    c.fromBufferAttribute(position, triangles[i + 2]);
    totalArea += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() * .5;
    areaTotals.push(totalArea);
  }
  if (totalArea === 0) throw new Error('红枫树模型里找不到原叶面');
  // Sakura Fantasy's red momiji spray is the lower-left tile of the CC0 atlas.
  const leafGeo = new T.PlaneGeometry(1, 1);
  const uv = leafGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, .002 + uv.getX(i) * .496, .002 + uv.getY(i) * .496);
  const leafMaterial = new T.MeshStandardMaterial({ map: atlas, color: '#efb9a4',
    alphaTest: .38, alphaToCoverage: true, side: T.DoubleSide,
    roughness: .85, metalness: 0, emissive: '#b8322a', emissiveIntensity: .14,
  });
  const count = Math.min(5080, Math.max(1940, Math.round(totalArea * 49)));
  const leafCloud = new T.InstancedMesh(leafGeo, leafMaterial, count);
  leafCloud.name = '红枫树冠';
  const random = makeRandom(2431);
  const pose = new T.Object3D();
  const tint = new T.Color();
  const samples = [];
  for (let i = 0; i < count; i++) {
    const area = random() * totalArea;
    let low = 0, high = areaTotals.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (areaTotals[mid] < area) low = mid + 1;
      else high = mid;
    }
    a.fromBufferAttribute(position, triangles[low * 3]);
    b.fromBufferAttribute(position, triangles[low * 3 + 1]);
    c.fromBufferAttribute(position, triangles[low * 3 + 2]);
    const spread = Math.sqrt(random());
    const t = random();
    pose.position.copy(a).multiplyScalar(1 - spread)
      .addScaledVector(b, spread * (1 - t)).addScaledVector(c, spread * t);
    pose.position.x += (random() - .5) * .27;
    pose.position.z += (random() - .5) * .27;
    pose.position.y += (random() - .5) * .20;
    pose.rotation.set(-1.08 + (random() - .5) * 1.4, (random() - .5) * 1.5, random() * tau, 'YXZ');
    // Mix broad sprays inside each branch's silhouette with smaller outer leaves.
    const size = .48 + Math.pow(random(), .86) * .52;
    pose.scale.set(size, size * (.77 + random() * .29), 1);
    pose.updateMatrix();
    leafCloud.setMatrixAt(i, pose.matrix);
    tint.setRGB(.78 + random() * .22, .76 + random() * .23, .69 + random() * .27);
    leafCloud.setColorAt(i, tint);
    if (i % 13 === 0) samples.push(pose.position.clone());
  }
  leafCloud.instanceMatrix.needsUpdate = true;
  leafCloud.instanceColor.needsUpdate = true;
  leafCloud.castShadow = true;
  leafCloud.receiveShadow = true;
  leafCloud.computeBoundingSphere();
  return { leafCloud, samples };
}

export function addWinterHeroMaple(scene, ground, isOnGround = (x, z) => ground(x, z) > -100) {
  const root = new T.Group();
  root.name = '悬崖红枫';
  const origin = new T.Vector3(MAPLE_X, ground(MAPLE_X, MAPLE_Z) - .075, MAPLE_Z);
  root.position.copy(origin);
  scene.add(root);
  const obstacles = [{ x: MAPLE_X, z: MAPLE_Z, radius: .65 }];
  const crown = [];
  let leafCloud;
  let elapsed = 0;
  const assets = import.meta.env.BASE_URL;
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const load = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const atlasUrl = assets + 'textures/winter/maple-atlas.webp' + (isRetry ? `?retry=${Date.now()}` : '');
    const [gltf, atlas] = await Promise.all([
      fetchGltf({ ...originalModels.potatoTree, label: '红枫树' }, { refresh: isRetry, loader: new GLTFLoader() }),
      withTimeout(new T.TextureLoader().loadAsync(atlasUrl), '红枫树叶贴图'),
    ]);
    if (isCancelled() || !root.parent) {
      atlas.dispose();
      return;
    }
    atlas.colorSpace = T.SRGBColorSpace;
    atlas.anisotropy = 4;
    let original;
    gltf.scene.traverse(object => { if (object.isMesh && !original) original = object; });
    if (!original?.material.map) {
      atlas.dispose();
      throw new Error('红枫树模型缺少原始树皮和叶片贴图');
    }
    const geometry = original.geometry;
    const { wood, leaves } = splitByBakedAlbedo(geometry, imagePixels(original.material.map));
    bendTree(geometry);
    const foliage = makeLeafCloud(geometry, leaves, atlas);
    geometry.setIndex(wood);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const trunk = new T.Mesh(geometry, winterBark(original.material));
    trunk.name = '红枫树.glb · 原树干';
    trunk.frustumCulled = false;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    original.material.metalnessMap?.dispose();
    original.material.dispose();
    leafCloud = foliage.leafCloud;
    leafCloud.frustumCulled = false;
    const roots = makeWinterMapleRoots(origin, ground, isOnGround, winterBark());
    root.clear();
    root.add(trunk, leafCloud, ...roots);
    root.updateMatrixWorld(true);
    crown.length = 0;
    crown.push(...foliage.samples.map(point => point.add(origin)));
    resolveReady(root);
  }, { label: '红枫树' });
  return {
    root, origin, obstacles, crown, ready, load,
    cancel: load.cancel,
    update(delta) {
      if (!leafCloud) return;
      elapsed += delta;
      leafCloud.position.x = Math.sin(elapsed * .8) * .015;
      leafCloud.position.z = Math.sin(elapsed * .62 + .35) * .013;
    },
  };
}
