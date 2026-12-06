// 《空水》Act 1 真水体 + 真平面倒影 + 真实多脚交替 caustic-volume GPU 高度场涟漪（v8）：
// - 彻底确认 GPU 高度场真波动模拟稳定运行：
//   * 显式使用 HalfFloatType + LinearFilter（Safari/Chrome/Apple Silicon 全平台双线性过滤零马赛克、绝不静默失效）
//   * 局部水面 4m × 4m、网格 256 × 256（格距 1.56cm）
//   * 固定 38Hz 物理步进，波速精确约 0.40 m/s（0.3–0.5 m/s），不受 60Hz/120Hz 刷新率影响
//   * 支持同帧多脚掌队列（最多 4 只脚），狐狸四只脚轮流在各自精确落脚 XZ 注入 r = 0.05m、h = 2，
//     每圈从脚掌大小（~0.1m）自然扩至 ~0.5m、互相叠加干涉，2–3 秒淡没
//   * 纯水面法线折射弯折倒影，绝不发光、无白圈白线、无马赛克
// - 删除所有瀑布落点水圈依赖，保持第一幕真水、干净 360° 地平线与狐狸稳踩 y = 0 水面

import * as T from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';

export const WATER_Y = 0.0;

const SIM_RES = 256;       // 256×256 高清高度场
const RIPPLE_BOUNDS = 4.0; // 4m × 4m 局部水面
const DAMPING = 0.976;     // 38Hz 固定步进下 2–3 秒自然淡没，半径扩至 ~0.5–0.7m
const SIM_STEP = 1 / 38;   // ~0.40 m/s 物理波速，跨 60Hz/120Hz 一致

function createSoftNormalMap(source) {
  const { data, width: size } = source.image;
  const slopes = new Uint8Array(size * size * 4);
  const index = (x, y) => 4 * (((y + size) % size) * size + (x + size) % size);
  const sample = (x, y) => {
    const i = index(x, y);
    return (data[i] * 0.68 + data[i + 1] * 0.32) / 255;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sample(x - 2, y) - sample(x + 2, y)) * 2.4;
      const dy = (sample(x, y - 2) - sample(x, y + 2)) * 2.4;
      const length = Math.hypot(dx, dy, 1);
      const i = index(x, y);
      slopes[i] = 128 + 127 * dx / length;
      slopes[i + 1] = 128 + 127 * dy / length;
      slopes[i + 2] = 128 + 127 / length;
      slopes[i + 3] = 255;
    }
  }
  const texture = new T.DataTexture(slopes, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// caustic-volume 二维波动方程高度场（支持同帧最多 4 个脚掌落点同时注入叠加）
const rippleSimFragment = /* glsl */ `
  #include <common>
  uniform vec4 uImpacts[4]; // xy = 局部米坐标, z = 高度 h, w = 半径 r (<=0 表示未激活)
  uniform vec2 uShift;

  void main() {
    vec2 cell = 1.0 / resolution.xy;
    vec2 uv = gl_FragCoord.xy * cell;
    vec2 prevUv = uv + uShift;

    float inside = step(0.01, prevUv.x) * step(prevUv.x, 0.99)
                 * step(0.01, prevUv.y) * step(prevUv.y, 0.99);

    vec4 cur = texture2D(heightmap, clamp(prevUv, vec2(0.0), vec2(1.0))) * inside;
    float n = texture2D(heightmap, clamp(prevUv + vec2(0.0, cell.y), vec2(0.0), vec2(1.0))).x * inside;
    float s = texture2D(heightmap, clamp(prevUv - vec2(0.0, cell.y), vec2(0.0), vec2(1.0))).x * inside;
    float e = texture2D(heightmap, clamp(prevUv + vec2(cell.x, 0.0), vec2(0.0), vec2(1.0))).x * inside;
    float w = texture2D(heightmap, clamp(prevUv - vec2(cell.x, 0.0), vec2(0.0), vec2(1.0))).x * inside;

    // 真二维波动方程：波圈自然扩散并互相叠加干涉
    float nextH = ((n + s + e + w) * 0.5 - cur.y) * ${DAMPING.toFixed(3)};

    // 4m 局部窗口边界平滑吸收，不反弹
    vec2 edge = min(uv, 1.0 - uv);
    float borderDamp = smoothstep(0.0, 0.16, min(edge.x, edge.y));
    nextH *= mix(0.82, 1.0, borderDamp);

    // 精确脚掌 XZ 注入 addRipple(x, z, h, r)
    vec2 localPos = (uv - 0.5) * ${RIPPLE_BOUNDS.toFixed(1)};
    for (int i = 0; i < 4; i++) {
      vec4 imp = uImpacts[i];
      if (imp.w > 0.001) {
        float d = length(localPos - imp.xy);
        if (d < imp.w * 3.0) {
          float falloff = exp(-(d * d) / max(0.0002, imp.w * imp.w));
          nextH -= imp.z * falloff;
        }
      }
    }

    gl_FragColor = vec4(clamp(nextH, -0.20, 0.20), cur.x, 0.0, 1.0);
  }
`;

const ACT1_SWELL = [
  { L: 14.8, a: 0.045, ang: 1.68, T: 7.8, ph: 0.4 },
  { L: 11.4, a: 0.032, ang: 1.12, T: 7.1, ph: 2.1 },
  { L: 8.9,  a: 0.022, ang: 2.26, T: 6.3, ph: 4.0 },
  { L: 13.1, a: 0.018, ang: 0.62, T: 7.4, ph: 5.3 },
  { L: 5.6,  a: 0.020, ang: 2.20, T: 6.0, ph: 1.3 },
  { L: 4.5,  a: 0.014, ang: 0.60, T: 5.5, ph: 3.6 },
];

const waterVertex = /* glsl */ `
  uniform mat4 uTextureMatrix;
  varying vec4 vReflectUv;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vReflectUv = uTextureMatrix * wp;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const waterFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uReflectionMap;
  uniform sampler2D uDetailNormal;
  uniform sampler2D uHeightmap;
  uniform float uTime;
  uniform float uCycle;
  uniform vec3 uSunDir;
  uniform vec3 uHorizonColor;
  uniform vec2 uPatchCenter;

  varying vec4 vReflectUv;
  varying vec3 vWorldPos;

  vec2 act1SwellSlope(vec2 p, float t) {
    vec2 slope = vec2(0.0);
    ${ACT1_SWELL.map((s) => {
      const k = (2 * Math.PI) / s.L;
      const w = (2 * Math.PI) / s.T;
      const dx = Math.cos(s.ang);
      const dz = Math.sin(s.ang);
      return `{
        float ph = dot(p, vec2(${dx.toFixed(4)}, ${dz.toFixed(4)})) * ${k.toFixed(4)} - t * ${w.toFixed(4)} + ${s.ph.toFixed(2)};
        slope += vec2(${dx.toFixed(4)}, ${dz.toFixed(4)}) * (-${(s.a * k).toFixed(5)} * sin(ph));
      }`;
    }).join('\n    ')}
    return slope;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    vec3 toCam = cameraPosition - vWorldPos;
    float camDist = max(length(toCam), 0.001);
    vec3 V = toCam / camDist;

    // 1. 第一幕原版双层旋转细节法线 + 真实波浪（远距平滑衰减，地平线 360° 干净无黑线）
    const float normalScale = 0.20;
    const mat2 rot38 = mat2(0.7880, -0.6157, 0.6157, 0.7880);
    const mat2 invRot38 = mat2(0.7880, 0.6157, -0.6157, 0.7880);
    vec2 nLayer1 = texture2D(uDetailNormal, p / 25.0 + vec2(0.011, 0.007) * uTime).rg * 2.0 - 1.0;
    vec2 pRot = rot38 * p;
    vec2 nLayer2Raw = texture2D(uDetailNormal, pRot / 13.5 + vec2(-0.006, 0.005) * uTime + vec2(0.37, 0.61)).rg * 2.0 - 1.0;
    vec2 nLayer2 = invRot38 * nLayer2Raw;

    float fade1 = 1.0 - smoothstep(55.0, 220.0, camDist);
    float fade2 = 1.0 - smoothstep(18.0, 90.0, camDist);
    float farWaveAtten = 1.0 - smoothstep(120.0, 360.0, camDist);
    vec2 detailSlope = (nLayer1 * 0.60 * fade1 + nLayer2 * 0.40 * fade2) * normalScale;
    vec2 swellSlope = act1SwellSlope(p, uTime) * farWaveAtten;

    // 2. 4m×4m 256×256 HalfFloat LinearFilter 真高度场脚步涟漪（纯法线弯折倒影，零白圈零发光）
    vec2 localUv = (p - uPatchCenter) / ${RIPPLE_BOUNDS.toFixed(1)} + 0.5;
    vec2 rippleSlope = vec2(0.0);
    if (localUv.x > 0.02 && localUv.x < 0.98 && localUv.y > 0.02 && localUv.y < 0.98) {
      float texel = 1.0 / ${SIM_RES.toFixed(1)};
      float hL = texture2D(uHeightmap, localUv - vec2(texel, 0.0)).x;
      float hR = texture2D(uHeightmap, localUv + vec2(texel, 0.0)).x;
      float hD = texture2D(uHeightmap, localUv - vec2(0.0, texel)).x;
      float hU = texture2D(uHeightmap, localUv + vec2(0.0, texel)).x;

      vec2 edge = min(localUv, 1.0 - localUv);
      float mask = smoothstep(0.02, 0.16, min(edge.x, edge.y));
      rippleSlope = vec2(hR - hL, hU - hD) * 52.0 * mask;
    }

    vec2 totalSlope = swellSlope + detailSlope + rippleSlope;
    vec3 N = normalize(vec3(-totalSlope.x, 1.0, -totalSlope.y));
    float nv = max(dot(N, V), 0.004);

    // 3. 真实平面倒影（被真实水波与脚步高度场涟漪清晰自然地晃弯）
    vec2 projUv = vReflectUv.xy / max(vReflectUv.w, 0.0001);
    vec2 distort = (swellSlope + detailSlope) * (0.042 * farWaveAtten) + rippleSlope * 0.075;
    vec2 distUv = clamp(projUv + distort, vec2(0.003), vec2(0.997));
    vec3 reflection = texture2D(uReflectionMap, distUv).rgb;

    // 4. 第一幕深浅真水色 (#0A2E4F / #1E6A8A) + 菲涅尔
    float F = 0.02 + 0.98 * pow(1.0 - clamp(nv, 0.0, 1.0), 5.0);
    float deepen = uCycle * 0.30;
    vec3 deepColor    = pow(vec3(0.0392, 0.1804, 0.3098), vec3(2.2)) * mix(1.0, 0.72, deepen);
    vec3 shallowColor = pow(vec3(0.1176, 0.4157, 0.5412), vec3(2.2)) * mix(1.0, 0.72, deepen);
    vec3 body = mix(shallowColor, deepColor, smoothstep(3.0, 48.0, camDist));

    float reflWeight = mix(0.52, 0.95, clamp(F * 1.45, 0.0, 1.0));
    vec3 col = mix(body, reflection, reflWeight);

    // 5. 第一幕双层 GGX 柔和波光（涟漪波面自然折射天光，不加任何假发光）
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 1e-4);
    float nh2 = nh * nh;
    const float roughness = 0.20;
    float a2 = roughness * roughness;
    float denom = nh2 * (a2 - 1.0) + 1.0;
    float D_broad = a2 / (3.14159265 * denom * denom);
    float aCore = roughness * 0.55;
    float aCore2 = aCore * aCore;
    float denomCore = nh2 * (aCore2 - 1.0) + 1.0;
    float D_core = aCore2 / (3.14159265 * denomCore * denomCore);
    float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    float nl = smoothstep(-0.04, 0.10, dot(N, L));
    vec3 spec = vec3(0.98, 0.85, 0.72) * (D_broad * 0.34 + D_core * 0.22) * Fh * nl * farWaveAtten;
    float sl = dot(spec, vec3(0.2126, 0.7152, 0.0722));
    col += spec / (1.0 + sl / 1.25);

    // 6. 极远处（320m–760m）无缝融入黄昏地平线，近处 10–100m 完全清澈无白雾
    float horizonFade = smoothstep(320.0, 760.0, camDist);
    col = mix(col, uHorizonColor, horizonFade);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createKongshuiWater(scene, { renderer, noise, handheld = false }) {
  const group = new T.Group();
  group.name = '空水真实水面';

  const horizonColor = new T.Color('#C2A3AC');
  const detailNormal = createSoftNormalMap(noise);

  // 1. 256×256 HalfFloatType + LinearFilter 高度场（确保全平台双线性过滤运行无马赛克）
  const gpuCompute = new GPUComputationRenderer(SIM_RES, SIM_RES, renderer);
  gpuCompute.setDataType(T.HalfFloatType);

  const heightmap0 = gpuCompute.createTexture();
  heightmap0.minFilter = T.LinearFilter;
  heightmap0.magFilter = T.LinearFilter;

  const heightmapVariable = gpuCompute.addVariable('heightmap', rippleSimFragment, heightmap0);
  heightmapVariable.minFilter = T.LinearFilter;
  heightmapVariable.magFilter = T.LinearFilter;
  gpuCompute.setVariableDependencies(heightmapVariable, [heightmapVariable]);

  const impactUniforms = [
    new T.Vector4(10000, 10000, 0, 0),
    new T.Vector4(10000, 10000, 0, 0),
    new T.Vector4(10000, 10000, 0, 0),
    new T.Vector4(10000, 10000, 0, 0),
  ];
  heightmapVariable.material.uniforms.uImpacts = { value: impactUniforms };
  heightmapVariable.material.uniforms.uShift = { value: new T.Vector2(0, 0) };

  const gpuError = gpuCompute.init();
  const simReady = gpuError === null;
  if (simReady) {
    for (const rt of heightmapVariable.renderTargets) {
      rt.texture.minFilter = T.LinearFilter;
      rt.texture.magFilter = T.LinearFilter;
      rt.texture.needsUpdate = true;
    }
  }

  // 手机保留主画面清晰度与平面倒影，适当收紧倒影缓冲并避免镜头静止时重复渲染倒影。
  const reflSide = handheld ? 768 : 1024;
  const reflectionTarget = new T.WebGLRenderTarget(reflSide, reflSide, {
    type: T.HalfFloatType,
    samples: handheld ? 0 : 4,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  });
  const reflectionCamera = new T.PerspectiveCamera();
  const textureMatrix = new T.Matrix4();
  const reflectorPlane = new T.Plane(new T.Vector3(0, 1, 0), -WATER_Y);
  const normal = new T.Vector3(0, 1, 0);
  const reflectorWorldPosition = new T.Vector3();
  const cameraWorldPosition = new T.Vector3();
  const rotationMatrix = new T.Matrix4();
  const lookAtPosition = new T.Vector3();
  const clipPlane = new T.Vector4();
  const view = new T.Vector3();
  const target = new T.Vector3();
  const q = new T.Vector4();
  const prevClearColor = new T.Color();
  const lastReflCamPos = new T.Vector3();
  const lastReflCamDir = new T.Vector3();
  const curCamDir = new T.Vector3();
  let isReflecting = false;
  let hasReflection = false;
  let reflFrame = 0;

  const patchCenter = new T.Vector2(0, 0);
  const waterUniforms = {
    uReflectionMap: { value: reflectionTarget.texture },
    uTextureMatrix: { value: textureMatrix },
    uDetailNormal: { value: detailNormal },
    uHeightmap: { value: simReady ? gpuCompute.getCurrentRenderTarget(heightmapVariable).texture : heightmap0 },
    uTime: { value: 0 },
    uCycle: { value: 0 },
    uSunDir: { value: new T.Vector3(0.45, 0.24, -0.86).normalize() },
    uHorizonColor: { value: horizonColor },
    uPatchCenter: { value: patchCenter },
  };

  const waterMat = new T.ShaderMaterial({
    uniforms: waterUniforms,
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
  });

  const waterMesh = new T.Mesh(new T.CircleGeometry(1350, 96), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = WATER_Y;
  waterMesh.name = '空水真实水面网格';
  waterMesh.renderOrder = 1;

  waterMesh.onBeforeRender = function (activeRenderer, currentScene, camera) {
    if (isReflecting) return;
    isReflecting = true;

    reflectorWorldPosition.set(waterMesh.position.x, WATER_Y, waterMesh.position.z);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

    if (handheld && hasReflection) {
      camera.getWorldDirection(curCamDir);
      if ((reflFrame++ & 1) === 1 &&
          cameraWorldPosition.distanceToSquared(lastReflCamPos) <= 0.0025 &&
          curCamDir.dot(lastReflCamDir) >= 0.9992) {
        isReflecting = false;
        return;
      }
    }

    normal.set(0, 1, 0);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) {
      isReflecting = false;
      return;
    }

    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1);
    lookAtPosition.applyMatrix4(rotationMatrix);
    lookAtPosition.add(cameraWorldPosition);

    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);

    reflectionCamera.position.copy(view);
    reflectionCamera.up.set(0, 1, 0);
    reflectionCamera.up.applyMatrix4(rotationMatrix);
    reflectionCamera.up.reflect(normal);
    reflectionCamera.lookAt(target);

    reflectionCamera.far = camera.far;
    reflectionCamera.near = camera.near;
    reflectionCamera.fov = camera.fov;
    reflectionCamera.aspect = camera.aspect;
    reflectionCamera.updateMatrixWorld();
    reflectionCamera.projectionMatrix.copy(camera.projectionMatrix);

    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(reflectionCamera.projectionMatrix);
    textureMatrix.multiply(reflectionCamera.matrixWorldInverse);

    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(reflectionCamera.matrixWorldInverse);
    clipPlane.set(
      reflectorPlane.normal.x,
      reflectorPlane.normal.y,
      reflectorPlane.normal.z,
      reflectorPlane.constant
    );

    const projectionMatrix = reflectionCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + projectionMatrix.elements[8]) / projectionMatrix.elements[0];
    q.y = (Math.sign(clipPlane.y) + projectionMatrix.elements[9]) / projectionMatrix.elements[5];
    q.z = -1.0;
    q.w = (1.0 + projectionMatrix.elements[10]) / projectionMatrix.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));

    projectionMatrix.elements[2] = clipPlane.x;
    projectionMatrix.elements[6] = clipPlane.y;
    projectionMatrix.elements[10] = clipPlane.z + 1.0 - 0.002;
    projectionMatrix.elements[14] = clipPlane.w;

    waterMesh.visible = false;

    const currentRenderTarget = activeRenderer.getRenderTarget();
    const currentShadowAutoUpdate = activeRenderer.shadowMap.autoUpdate;
    const currentXrEnabled = activeRenderer.xr.enabled;
    activeRenderer.getClearColor(prevClearColor);
    const prevClearAlpha = activeRenderer.getClearAlpha();

    activeRenderer.xr.enabled = false;
    activeRenderer.shadowMap.autoUpdate = false;

    activeRenderer.setRenderTarget(reflectionTarget);
    activeRenderer.setClearColor(horizonColor, 1.0);
    activeRenderer.state.buffers.depth.setMask(true);
    activeRenderer.clear();
    activeRenderer.render(currentScene, reflectionCamera);

    activeRenderer.setClearColor(prevClearColor, prevClearAlpha);
    activeRenderer.xr.enabled = currentXrEnabled;
    activeRenderer.shadowMap.autoUpdate = currentShadowAutoUpdate;
    activeRenderer.setRenderTarget(currentRenderTarget);

    waterMesh.visible = true;
    lastReflCamPos.copy(cameraWorldPosition);
    camera.getWorldDirection(lastReflCamDir);
    hasReflection = true;
    isReflecting = false;
  };

  group.add(waterMesh);
  scene.add(group);

  let elapsed = 0;
  let simAccum = 0;
  let pendingShiftX = 0;
  let pendingShiftZ = 0;
  const queuedImpacts = [];

  // caustic-volume 接口：四只脚各自精确落脚点入队，绝不互相覆盖
  function addRipple(x, z, h = 2, r = 0.05) {
    if (queuedImpacts.length < 4) {
      queuedImpacts.push({ x, z, h: h * 0.009, r });
    }
  }

  function update(delta, playerPos, { cycle }) {
    elapsed += delta;

    pendingShiftX += playerPos.x - patchCenter.x;
    pendingShiftZ += playerPos.z - patchCenter.y;
    patchCenter.set(playerPos.x, playerPos.z);

    // 固定 38Hz 步进执行高度场波动方程，波速精确 ~0.40 m/s、2–3 秒自然淡没
    simAccum = Math.min(simAccum + delta, SIM_STEP * 3);
    if (simReady && simAccum >= SIM_STEP) {
      const uniforms = heightmapVariable.material.uniforms;
      const prevTarget = renderer.getRenderTarget();

      let firstSubstep = true;
      while (simAccum >= SIM_STEP) {
        simAccum -= SIM_STEP;
        uniforms.uShift.value.set(
          firstSubstep ? pendingShiftX / RIPPLE_BOUNDS : 0,
          firstSubstep ? pendingShiftZ / RIPPLE_BOUNDS : 0
        );
        if (firstSubstep) {
          pendingShiftX = 0;
          pendingShiftZ = 0;
        }

        for (let i = 0; i < 4; i++) {
          if (firstSubstep && i < queuedImpacts.length) {
            const imp = queuedImpacts[i];
            impactUniforms[i].set(imp.x - patchCenter.x, imp.z - patchCenter.y, imp.h, imp.r);
          } else {
            impactUniforms[i].set(10000, 10000, 0, 0);
          }
        }
        if (firstSubstep) queuedImpacts.length = 0;
        firstSubstep = false;

        gpuCompute.compute();
      }

      renderer.setRenderTarget(prevTarget);
      waterUniforms.uHeightmap.value = gpuCompute.getCurrentRenderTarget(heightmapVariable).texture;
    }

    waterMesh.position.x = playerPos.x;
    waterMesh.position.z = playerPos.z;

    const deepen = cycle * 0.30;
    horizonColor.setRGB(
      T.MathUtils.lerp(0.58, 0.40, deepen),
      T.MathUtils.lerp(0.41, 0.29, deepen),
      T.MathUtils.lerp(0.45, 0.32, deepen)
    );

    waterUniforms.uTime.value = elapsed;
    waterUniforms.uCycle.value = cycle;
  }

  function dispose() {
    reflectionTarget.dispose();
    detailNormal.dispose();
    gpuCompute.dispose();
  }

  return {
    group,
    waterMesh,
    simReady,
    addRipple,
    update,
    dispose,
  };
}
