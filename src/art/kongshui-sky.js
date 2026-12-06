// 《空水》平滑大气天空、星辰与前方 55m 深灰褐细石球（v5）：
// - 球体：半径 40m，球心高度 80m，水平距离正前方 55m（(0, 80, -55)），底部离水面 40m
// - 几何：高分段 SphereGeometry(40, 128, 96)，关闭 flatShading，平滑法线
// - 材质：深灰褐色为主的细石纹，大幅压低斑点对比度、去除橙粉色花脸，只留隐约细石粒感，哑光不反光
// - 天空：#C2A3AC -> #7C8EA6 -> #1B2A4A -> #0E1626 平滑无色带无像素纹；地平线下沿无缝镜像防止反射黑线

import * as T from 'three';

export const SPHERE_CENTER = new T.Vector3(0, 80, -35);
export const SPHERE_RADIUS = 40;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFragment = /* glsl */ `
  precision highp float;
  uniform float uCycle;
  uniform vec3 uHorizonGlowDir;
  varying vec3 vDir;

  float triDither(vec2 p) {
    float r1 = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    float r2 = fract(sin(dot(p, vec2(39.3468, 11.135))) * 43758.5453);
    return (r1 + r2 - 1.0) / 255.0;
  }

  void main() {
    vec3 d = normalize(vDir);
    // 使用 abs(d.y) 让地平线极下方自然延展地平线色，彻底防止平面反射边缘采到黑像素
    float y = clamp(abs(d.y), 0.0, 1.0);
    float elev = pow(y, 0.72);

    vec3 cHorizon = pow(vec3(0.7608, 0.6392, 0.6745), vec3(2.2)); // #C2A3AC
    vec3 cMidLow  = pow(vec3(0.4863, 0.5569, 0.6510), vec3(2.2)); // #7C8EA6
    vec3 cMidHigh = pow(vec3(0.1059, 0.1647, 0.2902), vec3(2.2)); // #1B2A4A
    vec3 cZenith  = pow(vec3(0.0549, 0.0863, 0.1490), vec3(2.2)); // #0E1626

    float deepen = uCycle * 0.30;
    cHorizon *= mix(1.0, 0.68, deepen);
    cMidLow  *= mix(1.0, 0.70, deepen);
    cMidHigh *= mix(1.0, 0.74, deepen);
    cZenith  *= mix(1.0, 0.76, deepen);

    float w1 = exp(-elev * 5.2);
    float w2 = exp(-pow((elev - 0.24) * 3.4, 2.0));
    float w3 = exp(-pow((elev - 0.58) * 2.5, 2.0));
    float w4 = smoothstep(0.32, 1.0, elev);
    float wSum = w1 + w2 + w3 + w4 + 1e-5;
    vec3 col = (cHorizon * w1 + cMidLow * w2 + cMidHigh * w3 + cZenith * w4) / wSum;

    float az = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), uHorizonGlowDir), 0.0);
    float lowBand = exp(-y * 9.5);
    vec3 twilightGlow = pow(vec3(0.84, 0.72, 0.73), vec3(2.2)) * mix(1.0, 0.72, deepen);
    col = mix(col, twilightGlow, lowBand * (0.20 + 0.16 * pow(az, 2.0)));

    col += triDither(gl_FragCoord.xy) * 0.45;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
  }
`;

const starVertex = /* glsl */ `
  attribute float aSize;
  attribute float aBright;
  attribute float aPeriod;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    float alpha = aBright;
    if (aPeriod > 0.1) {
      float wave = 0.5 + 0.5 * sin(uTime * 6.2831853 / aPeriod + aPhase);
      float breath = smoothstep(0.0, 1.0, wave);
      alpha *= mix(0.28, 1.25, breath);
    }
    vAlpha = alpha;
    vColor = mix(vec3(1.0, 0.95, 0.89), vec3(0.95, 0.96, 1.0), fract(aPhase * 1.7));

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = aSize * uPixelRatio * (1.0 + 0.25 * step(0.1, aPeriod));
  }
`;

const starFragment = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv) * 2.0;
    if (r > 1.0) discard;
    float core = exp(-r * r * 7.5);
    float halo = exp(-r * r * 2.2) * 0.35;
    float intensity = (core + halo) * vAlpha;
    gl_FragColor = vec4(vColor * intensity * 1.5, intensity);
  }
`;

// 低对比深灰褐细石纹着色器（去除橙粉色斑点，只留克制隐约的细石粒感，哑光不反光）
const fineStoneVertex = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fineStoneFragment = /* glsl */ `
  precision highp float;
  uniform float uGazeBoost;
  uniform float uCycle;
  uniform vec3 uKeyDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float hash31(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
          mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
          mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += noise3(p) * a;
      p = p * 2.07 + vec3(11.3, 7.1, 5.9);
      a *= 0.5;
    }
    return v;
  }

  float microStoneHeight(vec3 p) {
    float g1 = noise3(p * 2.6);
    float g2 = noise3(p * 6.0);
    float g3 = noise3(p * 13.5);
    return g1 * 0.46 + g2 * 0.36 + g3 * 0.18;
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 p = vLocalPos;

    // 克制的细石粒微凹凸法线（避免噪点斑驳，保留真实哑光细石触感）
    float eps = 0.12;
    float h0 = microStoneHeight(p);
    vec3 grad = vec3(
      microStoneHeight(p + vec3(eps, 0.0, 0.0)) - h0,
      microStoneHeight(p + vec3(0.0, eps, 0.0)) - h0,
      microStoneHeight(p + vec3(0.0, 0.0, eps)) - h0
    ) / eps;
    vec3 bumpN = normalize(N - grad * 0.24);

    // 深灰褐色克制色板（彻底去掉橙粉色斑点，仅保留隐约细石粒变化）
    float softTone = fbm(p * 0.07 + 2.3);
    float fineGrain = noise3(p * 5.5) * 0.6 + noise3(p * 12.8) * 0.4;

    vec3 deepGrayBrown = pow(vec3(0.22, 0.20, 0.19), vec3(2.2));
    vec3 midGrayBrown  = pow(vec3(0.28, 0.26, 0.24), vec3(2.2));
    vec3 subtleGrain   = pow(vec3(0.32, 0.29, 0.27), vec3(2.2));

    vec3 albedo = mix(deepGrayBrown, midGrayBrown, smoothstep(0.25, 0.80, softTone) * 0.65);
    albedo = mix(albedo, subtleGrain, smoothstep(0.42, 0.86, fineGrain) * 0.16);
    albedo *= (0.94 + 0.12 * h0);

    // 柔和中性偏暖哑光光照（不再给石头打橙粉花脸）
    vec3 L = normalize(uKeyDir);
    float ndl = max(dot(bumpN, L), 0.0);
    float wrap = max(0.0, (dot(bumpN, L) + 0.28) / 1.28);

    float deepen = uCycle * 0.30;
    vec3 keyCol = vec3(0.84, 0.80, 0.77) * mix(1.0, 0.72, deepen);
    vec3 skyAmb = vec3(0.27, 0.31, 0.40) * (0.45 + 0.55 * clamp(bumpN.y * 0.5 + 0.5, 0.0, 1.0));
    vec3 waterBounce = vec3(0.30, 0.28, 0.30) * max(0.0, -bumpN.y) * 0.30;

    float rim = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 rimCol = pow(vec3(0.58, 0.55, 0.60), vec3(2.2)) * rim * 0.14;

    vec3 col = albedo * (keyCol * (ndl * 1.02 + wrap * 0.32) + skyAmb + waterBounce) + rimCol;

    float dist = length(cameraPosition - vWorldPos);
    float aerial = smoothstep(80.0, 340.0, dist) * 0.12;
    vec3 hazeCol = pow(vec3(0.56, 0.51, 0.58), vec3(2.2)) * mix(1.0, 0.72, deepen);
    col = mix(col, hazeCol, aerial);

    // 凝视 5 秒微亮 +15%
    col *= (1.0 + uGazeBoost);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createKongshuiSky(scene) {
  const group = new T.Group();
  group.name = '空水天穹与细石球';

  const skyUniforms = {
    uCycle: { value: 0 },
    uHorizonGlowDir: { value: new T.Vector3(0, 0, -1) },
  };
  const skyMat = new T.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: T.BackSide,
    depthWrite: false,
  });
  const skyMesh = new T.Mesh(new T.SphereGeometry(1400, 64, 48), skyMat);
  skyMesh.name = '空水天穹';
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  group.add(skyMesh);

  // 42 颗星星，其中 5 颗 6–8 秒慢呼吸闪烁
  const rand = mulberry32(20261128);
  const STAR_COUNT = 42;
  const starPositions = new Float32Array(STAR_COUNT * 3);
  const starSizes = new Float32Array(STAR_COUNT);
  const starBrights = new Float32Array(STAR_COUNT);
  const starPeriods = new Float32Array(STAR_COUNT);
  const starPhases = new Float32Array(STAR_COUNT);
  const twinklePeriods = [6.2, 6.7, 7.1, 7.5, 7.9];

  for (let i = 0; i < STAR_COUNT; i++) {
    const elev = T.MathUtils.degToRad(14 + Math.pow(rand(), 0.85) * 72);
    const azim = rand() * Math.PI * 2;
    const r = 1300;
    const cosE = Math.cos(elev);
    starPositions[i * 3] = Math.cos(azim) * cosE * r;
    starPositions[i * 3 + 1] = Math.sin(elev) * r;
    starPositions[i * 3 + 2] = Math.sin(azim) * cosE * r;

    starSizes[i] = 2.6 + Math.pow(rand(), 1.6) * 4.2;
    starBrights[i] = 0.28 + Math.pow(rand(), 1.3) * 0.72;
    starPeriods[i] = i < 5 ? twinklePeriods[i] : 0.0;
    starPhases[i] = rand() * Math.PI * 2;
  }

  const starGeo = new T.BufferGeometry();
  starGeo.setAttribute('position', new T.BufferAttribute(starPositions, 3));
  starGeo.setAttribute('aSize', new T.BufferAttribute(starSizes, 1));
  starGeo.setAttribute('aBright', new T.BufferAttribute(starBrights, 1));
  starGeo.setAttribute('aPeriod', new T.BufferAttribute(starPeriods, 1));
  starGeo.setAttribute('aPhase', new T.BufferAttribute(starPhases, 1));

  const starUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
  };
  const starMat = new T.ShaderMaterial({
    uniforms: starUniforms,
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const stars = new T.Points(starGeo, starMat);
  stars.name = '空水星辰';
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  group.add(stars);

  // 高分段平滑细石球（半径 40m，球心 (0, 80, -55)，球底 40m）
  const sphereUniforms = {
    uGazeBoost: { value: 0 },
    uCycle: { value: 0 },
    uKeyDir: { value: new T.Vector3(0.55, 0.42, 0.72).normalize() },
  };
  const sphereMat = new T.ShaderMaterial({
    uniforms: sphereUniforms,
    vertexShader: fineStoneVertex,
    fragmentShader: fineStoneFragment,
    flatShading: false,
  });
  const sphereGeo = new T.SphereGeometry(SPHERE_RADIUS, 128, 96);
  const sphereMesh = new T.Mesh(sphereGeo, sphereMat);
  sphereMesh.name = '深灰褐细石球';
  sphereMesh.position.copy(SPHERE_CENTER);
  sphereMesh.frustumCulled = false;
  group.add(sphereMesh);

  scene.add(group);

  let elapsed = 0;

  function update(delta, playerPos, gazeBoost = 0) {
    elapsed += delta;
    skyMesh.position.set(playerPos.x, 0, playerPos.z);
    stars.position.set(playerPos.x, 0, playerPos.z);

    const cycle = 0.5 - 0.5 * Math.cos((elapsed * Math.PI * 2) / 600);
    skyUniforms.uCycle.value = cycle;
    starUniforms.uTime.value = elapsed;
    sphereUniforms.uCycle.value = cycle;
    sphereUniforms.uGazeBoost.value = gazeBoost;

    return { cycle };
  }

  return {
    group,
    sphereMesh,
    update,
  };
}
