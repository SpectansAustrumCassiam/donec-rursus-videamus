import * as T from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadTrackedTexture } from './source-gltf.js';
import { createWinterClouds } from '../render/winter-clouds.js';
import { createWinterShafts } from '../render/winter-shafts.js';

const cloudLevel = -155;
const shelfBack = 25;
const shelfWidth = 28;
const smooth = T.MathUtils.smoothstep;
const mix = T.MathUtils.lerp;
const fract = n => n - Math.floor(n);
const hash = (x, z) => fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453123);

function noise(x, z) {
  const i = Math.floor(x), k = Math.floor(z);
  const a = smooth(x - i, 0, 1), b = smooth(z - k, 0, 1);
  return mix(mix(hash(i, k), hash(i + 1, k), a), mix(hash(i, k + 1), hash(i + 1, k + 1), a), b);
}

function fbm(x, z) {
  return noise(x, z) * .56 + noise(x * 2.17 + 27, z * 2.17) * .29
    + noise(x * 4.4, z * 4.4 + 15) * .15;
}

export function cliffEdge(z) {
  return -1.45 + Math.sin(z * .15 + .4) * .63 + .45 * Math.cos(z * .43) + 2.7 * smooth(-z, 12, 45);
}

export function winterTrailEnd(x) {
  return -4.45 + .68 * smooth(x, -.1, 3.1) + .24 * Math.sin(x * .79) * smooth(x, 0, 2);
}

export function isOnWinterGround(x, z) {
  return x >= cliffEdge(z) && x < shelfWidth && z >= winterTrailEnd(x) && z < shelfBack;
}

export function winterGround(x, z) {
  const inland = x - cliffEdge(z);
  if (inland < 0) return -125;
  const rise = .83 * smooth(inland, 2, 9) + .90 * smooth(-z, 10, 40);
  const rolls = .68 * fbm(x * .14 + 41, z * .15) + .24 * Math.sin(z * .19 + x * .32);
  const drifts = .73 * Math.pow(fbm(x * .27 + 62, z * .19 + 13), 2.4);
  return rise + rolls + drifts;
}

// Both the walkable surface and the rock faces sample the same curved lip.
function shelfPoint(across, along) {
  const approximateX = mix(cliffEdge(winterTrailEnd(0)), shelfWidth, across);
  const z = mix(winterTrailEnd(approximateX), shelfBack, along);
  const x = mix(cliffEdge(z), shelfWidth, across);
  return { x, z };
}

const shaderNoise = /* glsl */ `
  float wnHash(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float wnNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(wnHash(i), wnHash(i+vec2(1,0)), f.x),
      mix(wnHash(i+vec2(0,1)), wnHash(i+1.), f.x), f.y);
  }
  float wnFbm(vec2 p) {
    return wnNoise(p)*.56 + wnNoise(p*2.17+18.)*.29 + wnNoise(p*4.35+31.)*.15;
  }
`;

function snowMaterial(weather, rock) {
  const material = new T.MeshStandardMaterial({
    color: rock ? 0x5d6771 : 0xd5e1e7, roughness: rock ? .97 : .83,
    normalMap: weather.normal, normalScale: new T.Vector2(.46, .46),
  });
  material.customProgramCacheKey = () => rock ? 'winter-snow-rock' : 'winter-snow-ground';
  material.onBeforeCompile = shader => {
    shader.uniforms.winterTime = weather.time;
    shader.uniforms.winterCover = weather.cover;
    shader.uniforms.winterAlbedo = { value: weather.albedo };
    shader.vertexShader = `varying vec3 winterPos, winterNormal;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>', `
      #include <worldpos_vertex>
      vec4 winterWorld = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        winterWorld = instanceMatrix * winterWorld;
      #endif
      winterPos = (modelMatrix * winterWorld).xyz;
      winterNormal = normalize(inverseTransformDirection(transformedNormal, viewMatrix));
    `);
    // Derive snow UVs from position so the footprint tiles share the same photograph.
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      #ifdef USE_NORMALMAP
        vec4 texturePos = vec4(position, 1.);
        #ifdef USE_INSTANCING
          texturePos = instanceMatrix * texturePos;
        #endif
        vNormalMapUv = (modelMatrix * texturePos).xz * .62;
      #endif
    `);
    shader.fragmentShader = `varying vec3 winterPos, winterNormal; uniform float winterTime, winterCover; uniform sampler2D winterAlbedo;\n`
      + shaderNoise + shader.fragmentShader;
    // FBM mask and rare crystal glints adapted from SnowSystemThreeJS src/main.js (MIT).
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        vec2 field = winterPos.xz;
        float drift = wnFbm(field * vec2(.38, .74));
        float upslope = normalize(winterNormal).y;
        float ribs = wnFbm(vec2(winterPos.z*1.15+winterPos.y*.16, winterPos.y*.14));
        float snowUp = smoothstep(.29, .74, max(0.,upslope) + (drift-.5)*.33 - (1.-winterCover)*.35);
        float cover = ${rock ? 'snowUp' : 'smoothstep(.09, .32, drift - (1.-winterCover)*.30)'};
        float granules = wnNoise(field * 58.) - .5;
        float m = .86 + .13 * drift + .040 * granules;
        vec3 photo = texture2D(winterAlbedo, field*.62).rgb;
        vec3 snowShade = vec3(.86, .92, .97) * m * (.57 + .49*photo);
        ${rock ? 'diffuseColor.rgb *= .69 + .58*ribs; snowShade *= .82 + ribs*.22;' : ''}
        vec2 crystalUv = field * 49.;
        float seed = wnHash(floor(crystalUv));
        float twinkle = pow(.5 + .5*sin(winterTime*.8 + seed*174.), 8.);
        float speck = smoothstep(.27, .08, length(fract(crystalUv)-.5));
        float crystal = step(.993, seed) * twinkle * speck * (1.-smoothstep(5., 14., distance(cameraPosition, winterPos)));
        diffuseColor.rgb = mix(diffuseColor.rgb, snowShade, cover) + crystal*cover*.24;
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .88, cover);
        roughnessFactor = mix(roughnessFactor, .25, crystal*cover);
      `);
  };
  return material;
}

function makeField(scene, weather) {
  const geometry = new T.PlaneGeometry(1, 1, 108, 106);
  geometry.rotateX(-Math.PI / 2);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const { x, z } = shelfPoint(p.getX(i) + .5, p.getZ(i) + .5);
    p.setXYZ(i, x, winterGround(x + .00001, z), z);
  }
  geometry.computeVertexNormals();
  const field = new T.Mesh(geometry, snowMaterial(weather, false));
  field.receiveShadow = true;
  scene.add(field);

  // The cliff uses the same upper edge as the snow surface, then breaks into
  // asymmetric slate ridges below it. Wide shelves retain snow where they face up.
  const rockMaterial = snowMaterial(weather, true);
  rockMaterial.side = T.DoubleSide;
  for (const side of ['left', 'end']) {
    const wallGeometry = new T.PlaneGeometry(1, 1, side === 'left' ? 106 : 108, 72);
    const cliff = wallGeometry.attributes.position;
    for (let i = 0; i < cliff.count; i++) {
      const u = cliff.getX(i) + .5, t = .5 - cliff.getY(i);
      const { x, z } = side === 'left' ? shelfPoint(0, u) : shelfPoint(1 - u, 0);
      const distance = Math.pow(t, 1.35) * 145;
      const cliffRun = side === 'left' ? z - winterTrailEnd(0) : -(x - cliffEdge(winterTrailEnd(0)));
      const fissures = Math.pow(Math.abs(Math.sin(cliffRun*.64 + .22 * distance + fbm(cliffRun*.27,t*8.4)*2.6)), .46);
      const crag = 1.8 * fbm(cliffRun*.43 + 11, t*17.9) + 1.5*fissures;
      const ledges = .68*Math.sin(distance*.90 + cliffRun*.36) + .31*Math.sin(distance*1.58 + cliffRun*.87);
      const projection = (crag + ledges)*smooth(distance,0,2.7) + .12*distance;
      const corner = 1 - smooth(Math.abs(cliffRun), 0, 4);
      const dx = side === 'left' ? 1 : corner;
      const dz = side === 'end' ? 1 : corner;
      cliff.setXYZ(i, x - dx*projection, winterGround(x+.00001,z) - distance, z - dz*projection);
    }
    wallGeometry.computeVertexNormals();
    const wall = new T.Mesh(wallGeometry, rockMaterial);
    wall.name = side === 'left' ? '雪崖岩壁' : '枫树旁的雪崖尽头';
    wall.receiveShadow = true;
    scene.add(wall);
  }

  const facets = new T.IcosahedronGeometry(1, 2);
  facets.deleteAttribute('normal');
  facets.deleteAttribute('uv');
  const positions = facets.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const jag = .82 + .24 * fbm(x * 2.4 + 4, z * 2.6 + y * 2) + .04 * noise(x * 7, z * 7 + y * 7);
    positions.setXYZ(i, x * jag, Math.max(-.43, y * jag), z * jag);
  }
  const rock = mergeVertices(facets);
  facets.dispose();
  rock.computeVertexNormals();
  const placements = [
    [5.2, 5.4, .75, .42], [7.9, 1.6, .58, .44], [4.4, -4.8, .73, .34],
    [5.8, -5.5, 1.34, .72], [7.9, -14.7, 1.38, .83],
    [.1, -15.2, .70, .32], [11, -24, 1.20, .77],
  ];
  let statueBoulder;
  for (let i = 0; i < 25; i++) {
    const x = 6.8 + hash(i, 65) * 19;
    const z = 8 - hash(i, 56) * 56;
    const size = .12 + Math.pow(hash(i, 476), 2.1) * 2.25;
    const placement = [x, z, size, size * (.40 + .32 * hash(i, 4))];
    placements.push(placement);
    // This is the large stone on the skyline in the placement photo.
    if (i === 1) statueBoulder = placement;
  }
  const shelfStones = placements.filter(([x, z, size]) =>
    isOnWinterGround(x - size*.43, z - size*.43));
  const stones = new T.InstancedMesh(rock, snowMaterial(weather, true), shelfStones.length);
  const transform = new T.Object3D();
  const barriers = [];
  for (const [index, [x, z, size, height]] of shelfStones.entries()) {
    transform.position.set(x, winterGround(x, z) - height * .14, z);
    transform.scale.set(size, height, size * (.62 + hash(index, 122) * .43));
    transform.rotation.set(.15, index * 1.6, -.10);
    transform.updateMatrix();
    stones.setMatrixAt(index, transform.matrix);
    if (height > .29) barriers.push({ x, z, radius: size * .73 });
  }
  stones.receiveShadow = true;
  scene.add(stones);
  const [perchX, perchZ] = statueBoulder;
  const perchGround = winterGround(perchX, perchZ);
  const perchRay = new T.Raycaster(new T.Vector3(perchX, perchGround + 2, perchZ), new T.Vector3(0, -1, 0));
  const [perchHit] = perchRay.intersectObject(stones, false);
  const statuePerch = new T.Vector3(perchX, perchHit?.point.y ?? perchGround, perchZ);
  return { field, barriers, statuePerch };
}

function makeSky(scene, sun) {
  const sky = new T.Mesh(new T.SphereGeometry(2775, 24, 14), new T.ShaderMaterial({
    uniforms: { sun: { value: sun } },
    side: T.BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 worldSky;
      void main() {
        worldSky = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: shaderNoise + `
      varying vec3 worldSky;
      uniform vec3 sun;
      void main() {
        vec3 dir = normalize(worldSky);
        float h = smoothstep(-.02, .60, dir.y);
        float cosine = max(0., dot(dir, sun));
        vec3 color = mix(vec3(.76,.81,.88), vec3(.38,.47,.61), h);
        float cloud = wnFbm(vec2(dir.x*12. + dir.z*6., dir.y*23.));
        color = mix(color, vec3(.84,.85,.87), smoothstep(.32,.73,cloud) * .31);
        float corona = .35*pow(cosine,22.) + .82*pow(cosine,148.);
        float disc = smoothstep(.99968,.99988,cosine);
        color += vec3(1.30,1.06,.75) * (corona+disc*7.15);
        gl_FragColor = vec4(color,1.);
      }
    `,
  }));
  sky.renderOrder = -10;
  scene.add(sky);
}

export function buildWinterLandscape(scene, reducedMotion, mapleOrigin) {
  const sunDirection = new T.Vector3(-.29, .18, -.95).normalize();
  const height = Math.asin(sunDirection.y) * 180 / Math.PI;
  const highSun = smooth(height, 3, 38);
  const sun = new T.DirectionalLight('#fff2da', 3.14 + .32*highSun);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const s = sun.shadow.camera;
  s.left = s.bottom = -23;
  s.right = s.top = 23;
  s.near = 1; s.far = 108;
  sun.shadow.bias = -.00025;
  sun.shadow.normalBias = .021;
  sun.shadow.radius = 3;
  const bounce = new T.DirectionalLight('#e1ebf2', .26);
  bounce.position.set(4, 6, 7);
  scene.add(sun, sun.target, bounce, new T.HemisphereLight('#d5e6fa', '#9eabc2', .95));
  const time = { value: 0 };
  const cover = { value: .88 };
  const loadSnow = (file, color) => loadTrackedTexture(
    import.meta.env.BASE_URL + 'textures/winter/' + file,
    '雪地贴图',
    (texture) => {
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.anisotropy = 4;
      if (color) texture.colorSpace = T.SRGBColorSpace;
    },
  );
  const albedoEntry = loadSnow('snow02-diff.jpg', true);
  const normalEntry = loadSnow('snow02-normal.jpg', false);
  const albedo = albedoEntry.texture;
  const normal = normalEntry.texture;
  const loads = [
    { label: '雪地贴图', load: albedoEntry.load },
    { label: '雪地贴图', load: normalEntry.load },
  ];
  const { field, barriers, statuePerch } = makeField(scene, { time, cover, albedo, normal });
  makeSky(scene, sunDirection);
  const clouds = createWinterClouds(cloudLevel, sunDirection, time);
  const shafts = createWinterShafts(sun, {
    strength: 1.50, focus: mapleOrigin.clone().add(new T.Vector3(0, 3.35, 0)),
  });
  return {
    field, barriers, statuePerch, loads,
    look: {
      sun: sunDirection, clouds, shafts, rays: .043, rayColor: '#fff0de', exposure: .91, sat: .89,
      fogBase: '#bfcedf', fogWarm: '#ebe2d4', fogDensity: 3.8 / mix(4200, 13700, highSun) * .84,
      fogFalloff: .0017, layerH: [-47, -185, -320], layerAmt: [.42, .45, .65],
      layerScale: .010, wind: new T.Vector2(.52, .19),
      vignette: .18, grain: .0028, lift: '#0c1219', gain: '#ffffff',
    },
    update(delta, position) {
      time.value += delta * (reducedMotion ? .4 : 1);
      // Sakura Fantasy's weather approach: winter supplies existing ground cover,
      // and active snowfall eases the settled amount toward a slightly higher target.
      cover.value = T.MathUtils.damp(cover.value, .95, .25, delta);
      // Snap shadow projection by half a metre so the snow doesn't shimmer as the camera follows.
      sun.target.position.set(Math.round(position.x * 2) / 2, 0, Math.round(position.z * 2) / 2);
      sun.position.copy(sun.target.position).addScaledVector(sunDirection, 46);
    },
    dispose() { for (const { load } of loads) load.cancel?.(); albedo.dispose(); normal.dispose(); clouds.dispose(); shafts.dispose(); },
  };
}
