// 《空水》半透明奔涌大粒子瀑布系统（v7）：
// - 宽 14m、厚 4m、高 40m，位于出生点正前方 35m 球底正下方 (0, 0, -35)
// - 120,000 颗全 GPU 重力模拟速度拉长水丝粒子（InstancedMesh 面向相机公告牌）：
//   * 单颗透明度降至 0.15–0.30，透过水流能隐隐看到背后的天空与岩石球，彻底告别纯白实心柱
//   * 颜色以淡蓝 #BFD9E8 为主（不纯白、不发光、严格 NormalBlending）
//   * 密度中间稍密、两边渐稀成散开水丝，边缘不再齐整像墙
//   * 速度保持汹涌：向下初速 6.0 m/s + 全重力 9.8 m/s²，40m 落差约 2.31 秒砸底
// - 落点 15m 内三层全部同步改为半透明淡蓝白（双层异向翻滚泡沫盘 + 3,600 颗细水花 + 84 团 3–6m 软雾）
// - 瀑布全程刻意静音；天空与水面其他地方零散落白点

import * as T from 'three';
import { SPHERE_CENTER, SPHERE_RADIUS } from './kongshui-sky.js';

export const HERO_WATERFALL = {
  x: SPHERE_CENTER.x,
  z: SPHERE_CENTER.z,
  width: 14.0,
  thickness: 4.0,
  topY: SPHERE_CENTER.y - SPHERE_RADIUS, // 40.0m
};

const V0 = 6.0;
const GRAVITY = 9.8;
const FALL_HEIGHT = HERO_WATERFALL.topY;
const FALL_TIME = (-V0 + Math.sqrt(V0 * V0 + 2 * GRAVITY * FALL_HEIGHT)) / GRAVITY;

function createSoftRadialTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.5);
  g.addColorStop(0.00, 'rgba(255, 255, 255, 1.00)');
  g.addColorStop(0.32, 'rgba(255, 255, 255, 0.82)');
  g.addColorStop(0.68, 'rgba(255, 255, 255, 0.28)');
  g.addColorStop(1.00, 'rgba(255, 255, 255, 0.00)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new T.CanvasTexture(canvas);
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const torrentVertex = /* glsl */ `
  attribute vec3 aSpawn;    // 柱内初始偏移（中间密、两边渐稀）
  attribute vec4 aParams;   // x = 相位, y = 宽 (0.28..0.64m), z = 透明度 (0.15..0.30), w = 速度微调

  uniform float uTime;
  uniform float uFallTime;
  uniform float uV0;
  uniform float uGravity;
  uniform vec3 uOrigin;
  uniform vec3 uSphereCenter;
  uniform float uSphereRadius;

  varying vec2 vUv;
  varying float vAlpha;
  varying float vShade;

  void main() {
    vUv = uv;
    float spdMult = aParams.w;
    float cycle = uFallTime / spdMult;
    float t = mod(uTime + aParams.x * cycle, cycle);
    float life = t / cycle;

    // 保留汹涌初速 6 m/s + 全重力 9.8 m/s²
    float drop = (uV0 * spdMult) * t + 0.5 * (uGravity * spdMult * spdMult) * t * t;
    float vel = (uV0 * spdMult) + (uGravity * spdMult * spdMult) * t;

    vec3 center = uOrigin + aSpawn;
    center.y -= drop;
    // 越靠边缘横向扰动越松散，形成自然散开水丝
    float radialNorm = clamp(abs(aSpawn.x) / 7.0, 0.0, 1.0);
    center.x += sin(uTime * 2.4 + aParams.x * 24.0 + center.y * 0.25) * (0.12 + 0.28 * radialNorm) * life;
    center.z += cos(uTime * 2.1 + aParams.x * 19.0 + center.y * 0.25) * (0.10 + 0.20 * radialNorm) * life;

    // 球底与水面软淡出 + 边缘渐稀淡化（非齐整柱边）
    float distSphere = length(center - uSphereCenter) - uSphereRadius;
    float softTop = smoothstep(0.2, 2.8, distSphere) * smoothstep(0.0, 0.04, life);
    float softBot = smoothstep(-0.2, 0.9, center.y);
    float edgeFade = mix(1.0, 0.42, radialNorm * radialNorm);
    // 严格半透明（整体透明度低，能透出背后天空与球）
    vAlpha = aParams.z * softTop * softBot * edgeFade * 0.36;

    vShade = 0.85 + 0.15 * sin(aParams.x * 62.83 + uTime * 3.5);

    float width = aParams.y * mix(1.0, 0.68, radialNorm);
    float stretch = mix(3.2, 5.2, clamp((vel - 6.0) / 22.0, 0.0, 1.0));
    float height = width * stretch;

    vec3 toCam = cameraPosition - center;
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), vec3(toCam.x, 0.0, toCam.z) + vec3(0.0, 0.0, 1e-4)));
    vec3 up = vec3(0.0, 1.0, 0.0);

    vec3 worldPos = center + right * (position.x * width) + up * (position.y * height);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const torrentFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap;
  uniform float uBoost;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vShade;

  void main() {
    if (vAlpha <= 0.004) discard;
    float mask = texture2D(uMap, vUv).a;
    float alpha = mask * vAlpha;
    if (alpha <= 0.004) discard;

    // 淡蓝色 #BFD9E8 为主（绝不纯白实心）
    vec3 paleBlue = pow(vec3(0.7490, 0.8510, 0.9098), vec3(2.2));
    vec3 col = paleBlue * vShade * (1.0 + uBoost);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.30));
  }
`;

// 落点半透明翻滚泡沫盘（半径 8–10m 核心翻滚，至 15m 淡没，不纯白糊团）
const churnVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const churnFragment = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uBoost;
  varying vec2 vUv;

  vec2 grad2(vec2 p) {
    float a = fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453) * 6.2831853;
    return vec2(cos(a), sin(a));
  }

  float gnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(grad2(i), f);
    float b = dot(grad2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
    float c = dot(grad2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
    float d = dot(grad2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
    return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += gnoise(p) * a;
      p = p * 2.04 + vec2(3.7, 7.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = (vUv * 2.0 - 1.0) * 15.0;
    float r = length(p);
    if (r > 15.0) discard;

    float ang = atan(p.y, p.x);
    float foamA = fbm(p * 0.42 + vec2(uTime * 0.85, -uTime * 0.55));
    float foamB = fbm(p * 0.68 + vec2(-uTime * 0.62, uTime * 0.92) + 4.2);
    float boil = smoothstep(0.32, 0.80, foamA * 0.55 + foamB * 0.45);

    float radialScroll = r * 0.55 - uTime * 2.4;
    float streaks = fbm(vec2(ang * 5.5, radialScroll));
    float streakMask = smoothstep(0.40, 0.84, streaks);

    float coreZone = 1.0 - smoothstep(4.0, 10.0, r);
    float outerFade = 1.0 - smoothstep(7.5, 15.0, r);
    // 半透明翻滚白水，绝不纯白糊死
    float alpha = (coreZone * (0.28 + 0.24 * boil) + outerFade * streakMask * 0.34 * (0.5 + 0.5 * boil)) * outerFade;

    if (alpha < 0.006) discard;
    vec3 col = pow(vec3(0.75, 0.85, 0.91), vec3(2.2)) * (0.88 + 0.16 * boil) * (1.0 + uBoost);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.48));
  }
`;

// 落点半透明细碎溅水花（3,600 颗，弹起 2–5m 高）
const splashVertex = /* glsl */ `
  attribute vec3 aVel;
  attribute float aPhase;
  attribute float aSize;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;

  void main() {
    float dur = 1.15;
    float t = mod(uTime + aPhase * dur, dur);
    float u = t / dur;
    vec3 pos = position + aVel * t;
    pos.y -= 0.5 * 9.8 * t * t;
    float above = step(0.0, pos.y);
    pos.y = max(0.02, pos.y);

    vAlpha = above * sin(u * 3.14159265) * 0.34;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float dist = max(1.5, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (82.0 / dist), 1.5, 9.5);
  }
`;

const splashFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap;
  uniform float uBoost;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    float m = texture2D(uMap, gl_PointCoord).a;
    float a = m * vAlpha;
    if (a <= 0.004) discard;
    vec3 col = pow(vec3(0.75, 0.85, 0.91), vec3(2.2)) * (1.0 + uBoost);
    gl_FragColor = vec4(col, a);
  }
`;

// 落点大号半透明软雾（3–6m 软雾团，透明度 0.15–0.28，宽 15m 高 6m 缓升）
const mistBillboardVertex = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec4 aMist;
  uniform float uTime;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    vUv = uv;
    float lifeDur = 4.2;
    float t = mod(uTime + aMist.x * lifeDur, lifeDur);
    float u = t / lifeDur;

    vec3 center = aOrigin;
    center.y += 0.5 + u * 5.2;
    center.x += cos(aMist.w) * u * 3.0;
    center.z += sin(aMist.w) * u * 2.4;

    float fadeIn = smoothstep(0.0, 0.25, u);
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, u);
    vAlpha = aMist.z * fadeIn * fadeOut;

    float size = aMist.y * (0.80 + u * 0.45);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = center + (camRight * position.x + camUp * position.y) * size;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const mistBillboardFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap;
  uniform float uBoost;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    float m = texture2D(uMap, vUv).a;
    float a = m * m * vAlpha;
    if (a <= 0.004) discard;
    vec3 col = pow(vec3(0.75, 0.84, 0.90), vec3(2.2)) * (1.0 + uBoost * 0.4);
    gl_FragColor = vec4(col, a);
  }
`;

const dotVertex = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelRatio;
  varying float vAlpha;

  void main() {
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float dist = max(1.2, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (8.5 / dist), 1.8, 7.5);
  }
`;

const dotFragment = /* glsl */ `
  precision highp float;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv) * 2.0;
    if (r > 1.0) discard;
    float core = exp(-r * r * 12.0);
    float halo = exp(-r * r * 3.6) * 0.22;
    vec3 warmCol = vec3(1.00, 0.88, 0.65);
    float intensity = (core * 0.78 + halo) * vAlpha * 0.55;
    gl_FragColor = vec4(warmCol * intensity, clamp(intensity, 0.0, 0.62));
  }
`;

export function createKongshuiWaterfalls(scene) {
  const group = new T.Group();
  group.name = '空水半透明奔涌瀑布';

  const wf = HERO_WATERFALL;
  const softDotTex = createSoftRadialTexture();

  let seed = 20261129;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  // 高斯分布：中间稍密、两边渐稀，形成自然散开的水丝边缘
  const gauss = () => (rand() + rand() + rand() - 1.5) * 0.6667;

  // 1. 主下落层：120,000 颗半透明淡蓝 #BFD9E8 水丝粒子（单颗透明度 0.15–0.30）
  const TORRENT_COUNT = 120000;
  const quadGeo = new T.PlaneGeometry(1, 1);
  const spawnArr = new Float32Array(TORRENT_COUNT * 3);
  const paramArr = new Float32Array(TORRENT_COUNT * 4);

  for (let i = 0; i < TORRENT_COUNT; i++) {
    // 中间密、两边渐稀散开
    const gx = T.MathUtils.clamp(gauss() * 1.15, -1.0, 1.0);
    const gz = T.MathUtils.clamp(gauss() * 1.15, -1.0, 1.0);
    spawnArr[i * 3]     = gx * (wf.width * 0.55);
    spawnArr[i * 3 + 1] = -rand() * 1.6;
    spawnArr[i * 3 + 2] = gz * (wf.thickness * 0.55);

    paramArr[i * 4]     = rand();                     // 生命周期相位
    paramArr[i * 4 + 1] = 0.28 + rand() * 0.36;       // 宽 0.28–0.64m
    paramArr[i * 4 + 2] = 0.15 + rand() * 0.15;       // 透明度 0.15–0.30
    paramArr[i * 4 + 3] = 0.88 + rand() * 0.26;       // 速度微调
  }

  quadGeo.setAttribute('aSpawn', new T.InstancedBufferAttribute(spawnArr, 3));
  quadGeo.setAttribute('aParams', new T.InstancedBufferAttribute(paramArr, 4));

  const torrentMat = new T.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFallTime: { value: FALL_TIME },
      uV0: { value: V0 },
      uGravity: { value: GRAVITY },
      uOrigin: { value: new T.Vector3(wf.x, wf.topY, wf.z) },
      uSphereCenter: { value: SPHERE_CENTER.clone() },
      uSphereRadius: { value: SPHERE_RADIUS },
      uMap: { value: softDotTex },
      uBoost: { value: 0 },
    },
    vertexShader: torrentVertex,
    fragmentShader: torrentFragment,
    transparent: true,
    depthWrite: false,
    blending: T.NormalBlending,
  });

  const torrentMesh = new T.InstancedMesh(quadGeo, torrentMat, TORRENT_COUNT);
  torrentMesh.name = '瀑布半透明水丝粒子';
  torrentMesh.frustumCulled = false;
  torrentMesh.renderOrder = 3;
  group.add(torrentMesh);

  // 2. 落点半透明翻滚泡沫盘（15m 半径）
  const churnGeo = new T.PlaneGeometry(30, 30);
  churnGeo.rotateX(-Math.PI / 2);
  const churnMat = new T.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uBoost: { value: 0 } },
    vertexShader: churnVertex,
    fragmentShader: churnFragment,
    transparent: true,
    depthWrite: false,
    blending: T.NormalBlending,
  });
  const churnMesh = new T.Mesh(churnGeo, churnMat);
  churnMesh.position.set(wf.x, 0.05, wf.z);
  churnMesh.name = '落点半透明翻滚白水盘';
  churnMesh.renderOrder = 2;
  group.add(churnMesh);

  // 3. 落点半透明细碎溅水花（3,600 颗）
  const SPLASH_COUNT = 3600;
  const splashPos = new Float32Array(SPLASH_COUNT * 3);
  const splashVel = new Float32Array(SPLASH_COUNT * 3);
  const splashPhase = new Float32Array(SPLASH_COUNT);
  const splashSize = new Float32Array(SPLASH_COUNT);

  for (let i = 0; i < SPLASH_COUNT; i++) {
    const sx = gauss() * (wf.width * 0.55);
    const sz = gauss() * (wf.thickness * 0.7);
    splashPos[i * 3]     = wf.x + sx;
    splashPos[i * 3 + 1] = 0.04;
    splashPos[i * 3 + 2] = wf.z + sz;

    const h = 2.0 + rand() * 3.0;
    const vy = Math.sqrt(2 * 9.8 * h);
    const outAng = Math.atan2(sz, sx) + (rand() - 0.5) * 1.4;
    const hSpd = 0.8 + rand() * 3.4;
    splashVel[i * 3]     = Math.cos(outAng) * hSpd;
    splashVel[i * 3 + 1] = vy;
    splashVel[i * 3 + 2] = Math.sin(outAng) * hSpd;

    splashPhase[i] = rand();
    splashSize[i]  = 0.24 + rand() * 0.42;
  }

  const splashGeo = new T.BufferGeometry();
  splashGeo.setAttribute('position', new T.BufferAttribute(splashPos, 3));
  splashGeo.setAttribute('aVel', new T.BufferAttribute(splashVel, 3));
  splashGeo.setAttribute('aPhase', new T.BufferAttribute(splashPhase, 1));
  splashGeo.setAttribute('aSize', new T.BufferAttribute(splashSize, 1));

  const splashMat = new T.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uMap: { value: softDotTex },
      uBoost: { value: 0 },
    },
    vertexShader: splashVertex,
    fragmentShader: splashFragment,
    transparent: true,
    depthWrite: false,
    blending: T.NormalBlending,
  });
  const splashPoints = new T.Points(splashGeo, splashMat);
  splashPoints.name = '落点半透明溅水花';
  splashPoints.frustumCulled = false;
  splashPoints.renderOrder = 4;
  group.add(splashPoints);

  // 4. 落点大号软雾（84 团 3–6m 软雾，透明度 0.14–0.26）
  const MIST_COUNT = 84;
  const mistGeo = new T.PlaneGeometry(1, 1);
  const mistOrigins = new Float32Array(MIST_COUNT * 3);
  const mistParams = new Float32Array(MIST_COUNT * 4);

  for (let i = 0; i < MIST_COUNT; i++) {
    mistOrigins[i * 3]     = wf.x + (rand() - 0.5) * 14.5;
    mistOrigins[i * 3 + 1] = 0.0;
    mistOrigins[i * 3 + 2] = wf.z + (rand() - 0.5) * 7.0;

    mistParams[i * 4]     = i / MIST_COUNT;
    mistParams[i * 4 + 1] = 3.0 + rand() * 3.0;
    mistParams[i * 4 + 2] = 0.14 + rand() * 0.12;
    mistParams[i * 4 + 3] = rand() * Math.PI * 2;
  }
  mistGeo.setAttribute('aOrigin', new T.InstancedBufferAttribute(mistOrigins, 3));
  mistGeo.setAttribute('aMist', new T.InstancedBufferAttribute(mistParams, 4));

  const mistMat = new T.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: softDotTex },
      uBoost: { value: 0 },
    },
    vertexShader: mistBillboardVertex,
    fragmentShader: mistBillboardFragment,
    transparent: true,
    depthWrite: false,
    blending: T.NormalBlending,
  });
  const mistMesh = new T.InstancedMesh(mistGeo, mistMat, MIST_COUNT);
  mistMesh.name = '落点半透明大水雾';
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 5;
  group.add(mistMesh);

  // 5. 脚边 4 颗 & 手边 1 颗小暗微光点（未触发时完全透明，天空水面零散点）
  const GATHER_DOT_COUNT = 4;
  const COMPANION_DOT_INDEX = GATHER_DOT_COUNT;
  const TOTAL_DOTS = GATHER_DOT_COUNT + 1;

  const dotPositions = new Float32Array(TOTAL_DOTS * 3);
  const dotSizes = new Float32Array(TOTAL_DOTS);
  const dotAlphas = new Float32Array(TOTAL_DOTS);

  const gatherDots = Array.from({ length: GATHER_DOT_COUNT }, (_, i) => ({
    active: false, scattering: false,
    x: 0, y: 0.2, z: 0, alpha: 0,
    angle: (i / GATHER_DOT_COUNT) * Math.PI * 2 + 0.4,
    radius: 0.55 + (i % 3) * 0.16,
    height: 0.14 + (i % 2) * 0.10,
    vx: 0, vz: 0,
  }));

  const companionDot = {
    state: 'idle',
    cooldown: 120 + Math.random() * 60,
    timer: 0, pauseDuration: 2.5,
    x: 0, y: 0.35, z: -4, alpha: 0, sideAngle: 0.7,
  };

  const dotGeo = new T.BufferGeometry();
  dotGeo.setAttribute('position', new T.BufferAttribute(dotPositions, 3));
  dotGeo.setAttribute('aSize', new T.BufferAttribute(dotSizes, 1));
  dotGeo.setAttribute('aAlpha', new T.BufferAttribute(dotAlphas, 1));

  const dotMat = new T.ShaderMaterial({
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) } },
    vertexShader: dotVertex,
    fragmentShader: dotFragment,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const dotPoints = new T.Points(dotGeo, dotMat);
  dotPoints.name = '脚边与手边小微光点';
  dotPoints.frustumCulled = false;
  dotPoints.renderOrder = 6;
  group.add(dotPoints);

  scene.add(group);

  let elapsed = 0;
  let approachBoost = 0;

  function triggerCompanionDot(playerPos, heading = 0) {
    companionDot.state = 'approach';
    companionDot.timer = 0;
    companionDot.pauseDuration = 2.2 + Math.random() * 0.8;
    companionDot.sideAngle = heading + (Math.random() < 0.5 ? 0.85 : -0.85);
    companionDot.x = playerPos.x + Math.cos(companionDot.sideAngle) * 4.0;
    companionDot.z = playerPos.z + Math.sin(companionDot.sideAngle) * 4.0;
    companionDot.y = 0.85;
    companionDot.alpha = 0;
  }

  function update(delta, playerPos, playerSpeed, idleSeconds, foxHeading = 0) {
    elapsed += delta;

    const distToFall = Math.hypot(playerPos.x - wf.x, playerPos.z - wf.z);
    const targetBoost = distToFall <= 10.0 + wf.width * 0.5 ? 0.20 : 0.0;
    approachBoost = T.MathUtils.damp(approachBoost, targetBoost, 2.8, delta);

    torrentMat.uniforms.uTime.value = elapsed;
    torrentMat.uniforms.uBoost.value = approachBoost;
    churnMat.uniforms.uTime.value = elapsed;
    churnMat.uniforms.uBoost.value = approachBoost;
    splashMat.uniforms.uTime.value = elapsed;
    splashMat.uniforms.uBoost.value = approachBoost;
    mistMat.uniforms.uTime.value = elapsed;
    mistMat.uniforms.uBoost.value = approachBoost;

    const isGathering = idleSeconds >= 10.0 && playerSpeed < 0.05;
    for (let j = 0; j < GATHER_DOT_COUNT; j++) {
      const g = gatherDots[j];
      if (isGathering) {
        if (!g.active || g.scattering) {
          g.active = true;
          g.scattering = false;
          const spawnAng = g.angle + Math.random() * 0.6;
          g.x = playerPos.x + Math.cos(spawnAng) * (3.0 + j * 0.6);
          g.z = playerPos.z + Math.sin(spawnAng) * (3.0 + j * 0.6);
          g.y = 0.5 + j * 0.12;
        }
        const orbitAng = g.angle + elapsed * (0.28 + j * 0.06);
        const targetX = playerPos.x + Math.cos(orbitAng) * g.radius;
        const targetZ = playerPos.z + Math.sin(orbitAng) * g.radius;
        const targetY = g.height + 0.04 * Math.sin(elapsed * 1.4 + j * 1.7);
        g.x = T.MathUtils.damp(g.x, targetX, 1.4, delta);
        g.z = T.MathUtils.damp(g.z, targetZ, 1.4, delta);
        g.y = T.MathUtils.damp(g.y, targetY, 1.6, delta);
        g.alpha = T.MathUtils.damp(g.alpha, 0.78, 1.8, delta);
      } else if (g.active) {
        if (!g.scattering) {
          g.scattering = true;
          const dx = g.x - playerPos.x;
          const dz = g.z - playerPos.z;
          const len = Math.max(0.05, Math.hypot(dx, dz));
          g.vx = (dx / len) * (1.2 + j * 0.25);
          g.vz = (dz / len) * (1.2 + j * 0.25);
        }
        g.x += g.vx * delta;
        g.z += g.vz * delta;
        g.y += 0.20 * delta;
        g.alpha = Math.max(0, g.alpha - delta * 0.95);
        if (g.alpha <= 0.005) { g.active = false; g.scattering = false; }
      }

      dotPositions[j * 3]     = g.x;
      dotPositions[j * 3 + 1] = g.y;
      dotPositions[j * 3 + 2] = g.z;
      dotSizes[j] = 1.7;
      dotAlphas[j] = g.alpha;
    }

    if (companionDot.state === 'idle') {
      companionDot.cooldown -= delta;
      if (companionDot.cooldown <= 0) triggerCompanionDot(playerPos, foxHeading);
    } else if (companionDot.state === 'approach') {
      const targetX = playerPos.x + Math.cos(companionDot.sideAngle) * 0.42;
      const targetZ = playerPos.z + Math.sin(companionDot.sideAngle) * 0.42;
      const targetY = 0.34 + 0.04 * Math.sin(elapsed * 2.0);
      companionDot.x = T.MathUtils.damp(companionDot.x, targetX, 1.5, delta);
      companionDot.z = T.MathUtils.damp(companionDot.z, targetZ, 1.5, delta);
      companionDot.y = T.MathUtils.damp(companionDot.y, targetY, 1.5, delta);
      companionDot.alpha = T.MathUtils.damp(companionDot.alpha, 0.82, 2.0, delta);
      if (Math.hypot(companionDot.x - targetX, companionDot.z - targetZ) < 0.09) {
        companionDot.state = 'pause';
        companionDot.timer = 0;
      }
    } else if (companionDot.state === 'pause') {
      companionDot.timer += delta;
      const targetX = playerPos.x + Math.cos(companionDot.sideAngle) * 0.42;
      const targetZ = playerPos.z + Math.sin(companionDot.sideAngle) * 0.42;
      companionDot.x = T.MathUtils.damp(companionDot.x, targetX, 2.5, delta);
      companionDot.z = T.MathUtils.damp(companionDot.z, targetZ, 2.5, delta);
      companionDot.y = 0.34 + 0.03 * Math.sin(elapsed * 2.4);
      if (companionDot.timer >= companionDot.pauseDuration) {
        companionDot.state = 'leave';
        companionDot.timer = 0;
      }
    } else if (companionDot.state === 'leave') {
      companionDot.timer += delta;
      companionDot.x += Math.cos(companionDot.sideAngle + 0.5) * 0.75 * delta;
      companionDot.z += Math.sin(companionDot.sideAngle + 0.5) * 0.75 * delta;
      companionDot.y += 0.20 * delta;
      companionDot.alpha = Math.max(0, companionDot.alpha - delta * 0.35);
      if (companionDot.alpha <= 0.005) {
        companionDot.state = 'idle';
        companionDot.cooldown = 120 + Math.random() * 60;
      }
    }

    dotPositions[COMPANION_DOT_INDEX * 3]     = companionDot.x;
    dotPositions[COMPANION_DOT_INDEX * 3 + 1] = companionDot.y;
    dotPositions[COMPANION_DOT_INDEX * 3 + 2] = companionDot.z;
    dotSizes[COMPANION_DOT_INDEX] = 1.9;
    dotAlphas[COMPANION_DOT_INDEX] = companionDot.alpha;

    dotGeo.attributes.position.needsUpdate = true;
    dotGeo.attributes.aSize.needsUpdate = true;
    dotGeo.attributes.aAlpha.needsUpdate = true;

    return { maxApproachBoost: approachBoost };
  }

  return {
    group,
    heroWaterfall: HERO_WATERFALL,
    triggerCompanionDot,
    update,
  };
}
