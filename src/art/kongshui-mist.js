// 《空水》龙椅向外扩张“风起云涌”贴水面薄雾流 + 脚边/手边小微光点（v8 + 补充）：
// - 无瀑布，但保留并强化一缕缕贴着水面流动的白雾：
//   * 中心在龙椅位置 (0, 0, -35)，雾气从龙椅脚下生出、向四周往外拉长流动
//   * 离水面 0.2–1.0m 低矮贴水，一波波带起伏地涌动（非匀速平移），外流速度约 1–2 m/s
//   * 龙椅附近稍浓，往外越来越淡，扩至 30–40m 淡没；整体薄透，可透过雾看见水面与倒影
//   * 龙椅与三杯麻辣烫周围清晰通透，10m 外一眼看清龙椅与三杯麻辣烫
// - 保留站立 10s 脚边聚拢 4 颗小暗光点 & 每 2–3 分钟手边停留 1 颗小暗光点（平时透明）

import * as T from 'three';

export const THRONE_CENTER = new T.Vector3(0, 0, -35);

const mistWispVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// 从龙椅脚下向外一波波涌开的贴水面薄雾流（纯解析平滑梯度噪声，零马赛克）
const mistWispFragment = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uLayerAlpha;
  uniform float uLayerPhase;
  uniform float uSpeed;       // 1.0–2.0 m/s 慢速外流
  uniform float uHeavy;
  varying vec2 vUv;
  varying vec3 vWorldPos;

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
      p = p * 2.03 + vec2(4.1, 2.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    // 局部坐标 [-40m, +40m]，原点在龙椅脚下
    vec2 p = (vUv * 2.0 - 1.0) * 40.0;
    float r = length(p);
    if (r > 40.0 || r < 0.45) discard;

    // 极坐标顺径向拉长：一缕一缕从龙椅往外吹的雾丝
    float ang = atan(p.y, p.x);
    // 用 cos/sin 避免 atan 在 ±π 处产生接缝
    vec2 dir = p / max(r, 0.001);

    // 一波波有起伏的脉冲涌动（非匀速平移）
    float wavePhase = r * 0.28 - uTime * (uSpeed * 0.42) + uLayerPhase;
    float surge = 0.50 + 0.50 * sin(wavePhase);
    float surgeEnvelope = mix(0.45, 1.0, surge * surge);

    // 沿径向拉长的雾缕：切向高频成缕、径向低频拉长
    float radialScroll = r * 0.14 - uTime * (uSpeed * 0.14) + uLayerPhase;
    vec2 wispCoordA = vec2(dir.x * 3.8 + radialScroll * 0.35, dir.y * 3.8 - radialScroll * 0.25);
    vec2 wispCoordB = vec2(cos(ang * 2.0) * 2.2 + radialScroll, sin(ang * 2.0) * 2.2 + radialScroll * 0.6);

    float nA = fbm(wispCoordA + vec2(radialScroll * 0.55));
    float nB = fbm(wispCoordB + vec2(nA * 1.4));
    // 清晰分出一缕缕雾带与透光空隙（透过雾可见水面与倒影）
    float wisps = smoothstep(0.36, 0.78, nA * 0.55 + nB * 0.45);
    float fineWisps = smoothstep(0.48, 0.84, nB);

    // 龙椅正中心 1.0m 内掏空淡入，确保龙椅与座面三杯麻辣烫 100% 清晰不被白雾糊住
    float innerClear = smoothstep(0.65, 2.2, r);
    // 龙椅附近（2–10m）稍浓，往外越来越淡，30–40m 完全淡没
    float radialFalloff = (1.0 - smoothstep(6.0, 38.0, r)) * (0.45 + 0.55 * (1.0 - smoothstep(2.0, 18.0, r)));

    float alpha = (wisps * 0.75 + fineWisps * 0.35) * surgeEnvelope * innerClear * radialFalloff * uLayerAlpha;
    if (alpha < 0.004) discard;

    // 柔和温润的淡雾色，薄透不发死白
    vec3 mistCol = pow(mix(vec3(0.84, 0.87, 0.90), vec3(0.55, 0.62, 0.71), uHeavy), vec3(2.2));
    gl_FragColor = vec4(mistCol, clamp(alpha, 0.0, 0.28));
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

export function createKongshuiMist(scene, { center = THRONE_CENTER, royal = false } = {}) {
  const group = new T.Group();
  group.name = '龙椅风起云涌贴水薄雾';

  // 三层贴水面薄雾（高 0.22m、0.52m、0.88m），错速错相形成立体涌动而不挡视线
  const layers = royal ? [
    { y: .16, alpha: .39, speed: 2.45, phase: 0 },
    { y: .37, alpha: .29, speed: 1.75, phase: 2.1 },
    { y: .65, alpha: .20, speed: 2.25, phase: 4.3 },
  ] : [
    { y: 0.22, alpha: 0.24, speed: 1.55, phase: 0.0 },
    { y: 0.52, alpha: 0.17, speed: 1.25, phase: 2.1 },
    { y: 0.88, alpha: 0.11, speed: 1.80, phase: 4.3 },
  ];

  const planeGeo = new T.PlaneGeometry(80, 80, 1, 1);
  planeGeo.rotateX(-Math.PI / 2);

  const layerMats = [];
  for (const l of layers) {
    const mat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLayerAlpha: { value: l.alpha },
        uLayerPhase: { value: l.phase },
        uSpeed: { value: l.speed },
        uHeavy: { value: Number(royal) },
      },
      vertexShader: mistWispVertex,
      fragmentShader: mistWispFragment,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.NormalBlending,
    });
    const mesh = new T.Mesh(planeGeo, mat);
    mesh.position.set(center.x, l.y, center.z);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    group.add(mesh);
    layerMats.push(mat);
  }

  if (royal) {
    scene.add(group);
    return {
      group,
      update(delta) { for (const mat of layerMats) mat.uniforms.uTime.value += delta; },
    };
  }

  // 站立 10 秒脚边聚拢（4 颗）+ 每 2–3 分钟手边停留（1 颗）小暗微光点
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

    for (const mat of layerMats) {
      mat.uniforms.uTime.value = elapsed;
    }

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
  }

  return {
    group,
    triggerCompanionDot,
    update,
  };
}
