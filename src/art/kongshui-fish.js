// 《空水》空中 10 条围着狐狸游动的真实银鱼群与透明小泡泡模块（v11）：
// - 加载 public/models/silver-fish.glb，减至 10 条体长 1.0–2.5m、高度 1.5–4.0m 的银鱼，帧率流畅
// - 以狐狸为中心，半径 5–15m 各自沿独立椭圆轨道慢速绕游（顺逆时针交错，不排队、不扎堆）
// - 狐狸移动时鱼群中心平滑跟随；狐狸站住时鱼继续绕游，并主动避开狐狸与龙椅
// - 保持 maxlibin/threejs-fish-tank createSwimNodes GLSL 行波摆尾与 2–5cm 低透明小透明球泡泡

import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { loadOriginalModel } from './source-gltf.js';
import { THRONE_CENTER } from './kongshui-mist.js';

const FISH_MODEL_FILE = 'silver-fish.glb';
const FISH_COUNT = 10;

// 确定性生成 10 条围着狐狸慢速绕游的独立椭圆轨道（半径 5–15m、高 1.5–4.0m、体长 1.0–2.5m）
function buildSchoolSpecs(count = FISH_COUNT) {
  let seed = 77319284;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const specs = [];
  for (let i = 0; i < count; i++) {
    // 半径均匀分布于 5.5–14.5m，长短轴与倾角各异，绝不排队或挤成一团
    const t = i / count;
    const baseRadius = 5.6 + t * 8.6 + (rand() - 0.5) * 1.1;
    const rx = T.MathUtils.clamp(baseRadius * (0.88 + rand() * 0.24), 5.2, 14.8);
    const rz = T.MathUtils.clamp(baseRadius * (0.82 + rand() * 0.28), 5.2, 14.8);
    const tilt = rand() * Math.PI; // 椭圆旋转角错开
    const length = 1.0 + rand() * 1.5;      // 1.0–2.5m
    const height = 1.65 + rand() * 2.15;    // 1.65–3.8m（浮动后严格在 1.5–4.0m 内）
    const speedMult = 0.42 + rand() * 0.30; // 慢速舒缓游动
    const freq = 1.85 + rand() * 0.80;      // 1.85–2.65 Hz
    const angle0 = (i / count) * Math.PI * 2 + rand() * 0.55;
    const cw = i % 2 === 0 ? 1 : -1;        // 顺逆时针交错
    const bobAmp = 0.16 + rand() * 0.18;
    const bobFreq = 0.45 + rand() * 0.35;
    specs.push({ length, height, rx, rz, tilt, speedMult, freq, angle0, cw, bobAmp, bobFreq });
  }
  return specs;
}

const SCHOOL_SPECS = buildSchoolSpecs(FISH_COUNT);

function patchFishSwimMaterial(material, uniforms, bendDirLocal) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSwimPhase = uniforms.uSwimPhase;
    shader.uniforms.uSwimAmp = uniforms.uSwimAmp;
    shader.uniforms.uBodyWaves = uniforms.uBodyWaves;
    shader.uniforms.uTurnBend = uniforms.uTurnBend;
    shader.uniforms.uBendDir = { value: bendDirLocal.clone() };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aSpine;
         uniform float uSwimPhase;
         uniform float uSwimAmp;
         uniform float uBodyWaves;
         uniform float uTurnBend;
         uniform vec3 uBendDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float s = clamp(aSpine, 0.0, 1.0);
         float env = pow(s, 1.75);
         float wave = sin(6.2831853 * uBodyWaves * s - uSwimPhase);
         float bend = uSwimAmp * env * wave + uTurnBend * (s * s);
         transformed += uBendDir * bend;`
      );
  };
  material.needsUpdate = true;
}

const bubbleSphereVertex = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const bubbleSphereFragment = /* glsl */ `
  precision highp float;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(vec3(0.45, 0.72, 0.52));
    vec3 H = normalize(L + V);

    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0), 96.0);
    float softBody = mix(0.24, 0.08, ndv);

    vec3 col = vec3(0.84, 0.91, 0.96) + vec3(1.0, 0.98, 0.94) * spec * 1.4;
    float alpha = clamp(softBody * 0.85 + spec * 0.52, 0.0, 0.35);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createKongshuiFish(scene) {
  const root = new T.Group();
  root.name = '空水十条绕狐银鱼群';

  const swimmers = [];
  let loadedModel = false;
  const schoolCenter = new T.Vector3(0, 0, 0);
  let centerInitialized = false;

  // 2–5cm 小透明球泡泡池（80 颗供 10 条鱼随机复用）
  const BUBBLE_COUNT = 80;
  const bubbleGeo = new T.SphereGeometry(1, 12, 8);
  const bubbleMat = new T.ShaderMaterial({
    vertexShader: bubbleSphereVertex,
    fragmentShader: bubbleSphereFragment,
    transparent: true,
    depthWrite: false,
  });
  const bubbleMesh = new T.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_COUNT);
  bubbleMesh.name = '透明小泡泡';
  bubbleMesh.frustumCulled = false;
  bubbleMesh.renderOrder = 5;

  const zeroMatrix = new T.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < BUBBLE_COUNT; i++) bubbleMesh.setMatrixAt(i, zeroMatrix);
  bubbleMesh.instanceMatrix.needsUpdate = true;
  root.add(bubbleMesh);

  const bubbles = Array.from({ length: BUBBLE_COUNT }, () => ({
    active: false,
    x: 0, y: -10, z: 0,
    age: 0, life: 4.0,
    radius: 0.016,
    wobblePhase: 0,
    riseSpeed: 0.30,
  }));

  const load = loadOriginalModel({ original: FISH_MODEL_FILE, label: '银鱼' }, (gltf) => {
    loadedModel = true;
    const template = gltf.scene;
    template.updateMatrixWorld(true);

    const rawBox = new T.Box3().setFromObject(template);
    const rawSize = rawBox.getSize(new T.Vector3());
    const rawCenter = rawBox.getCenter(new T.Vector3());
    const rawLength = Math.max(rawSize.x, 0.001);

    const invTemplate = template.matrixWorld.clone().invert();
    const tmpPos = new T.Vector3();

    template.traverse((node) => {
      if (!node.isMesh) return;
      const toTemplate = invTemplate.clone().multiply(node.matrixWorld);
      const posAttr = node.geometry.attributes.position;
      const spine = new Float32Array(posAttr.count);
      for (let i = 0; i < posAttr.count; i++) {
        tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(toTemplate);
        spine[i] = T.MathUtils.clamp((rawBox.max.x - tmpPos.x) / rawLength, 0, 1);
      }
      node.geometry.setAttribute('aSpine', new T.BufferAttribute(spine, 1));
    });

    for (const spec of SCHOOL_SPECS) {
      const model = cloneSkinned(template);
      const scale = spec.length / rawLength;

      const orientPivot = new T.Group();
      model.scale.setScalar(scale);
      model.position.set(-rawCenter.x * scale, -rawCenter.y * scale, -rawCenter.z * scale);
      orientPivot.rotation.y = -Math.PI / 2;
      orientPivot.add(model);
      orientPivot.updateMatrixWorld(true);

      const swimUniforms = {
        uSwimPhase: { value: spec.angle0 },
        uSwimAmp: { value: spec.length * 0.085 },
        uBodyWaves: { value: 1.15 },
        uTurnBend: { value: 0 },
      };

      const invPivot = orientPivot.matrixWorld.clone().invert();
      const mat3Inv = new T.Matrix3();
      const pivotLateral = new T.Vector3(1, 0, 0);

      model.traverse((node) => {
        if (!node.isMesh) return;
        node.castShadow = false;
        node.frustumCulled = false;

        const toPivot = invPivot.clone().multiply(node.matrixWorld);
        const fromPivot = toPivot.clone().invert();
        mat3Inv.setFromMatrix4(fromPivot);
        const bendDirLocal = pivotLateral.clone().applyMatrix3(mat3Inv);

        const mats = Array.isArray(node.material) ? node.material : [node.material];
        const clonedMats = mats.map((m) => {
          const cm = m.clone();
          patchFishSwimMaterial(cm, swimUniforms, bendDirLocal);
          return cm;
        });
        node.material = Array.isArray(node.material) ? clonedMats : clonedMats[0];
      });

      const mouthAnchor = new T.Object3D();
      mouthAnchor.name = 'FishMouth';
      mouthAnchor.position.set(0, 0, (rawBox.max.x - rawCenter.x) * scale);
      orientPivot.add(mouthAnchor);

      const carrier = new T.Group();
      carrier.add(orientPivot);
      root.add(carrier);

      // 估算周长以保持稳定的慢速线速度
      const perimeter = Math.PI * (3 * (spec.rx + spec.rz) - Math.sqrt((3 * spec.rx + spec.rz) * (spec.rx + 3 * spec.rz)));
      swimmers.push({
        spec,
        carrier,
        mouthAnchor,
        perimeter: Math.max(perimeter, 10),
        swimUniforms,
        angle: spec.angle0,
        bobTime: spec.angle0,
        swimPhase: spec.angle0,
        bubbleTimer: 0.4 + Math.random() * 1.6,
        smoothPos: new T.Vector3(),
        prevPos: new T.Vector3(),
        initialized: false,
        smoothBank: 0,
        smoothTurn: 0,
      });
    }
    root.updateMatrixWorld(true);
  }, new GLTFLoader());

  scene.add(root);

  const desiredPos = new T.Vector3();
  const moveDir = new T.Vector3();
  const mouthWorld = new T.Vector3();
  const lookMatrix = new T.Matrix4();
  const targetQuat = new T.Quaternion();
  const bankQuat = new T.Quaternion();
  const upVec = new T.Vector3(0, 1, 0);
  const zAxis = new T.Vector3(0, 0, 1);
  const dummy = new T.Object3D();

  function spawnBubbleAt(anchor) {
    const slot = bubbles.find((b) => !b.active);
    if (!slot) return;
    anchor.getWorldPosition(mouthWorld);
    slot.active = true;
    slot.x = mouthWorld.x + (Math.random() - 0.5) * 0.08;
    slot.y = mouthWorld.y + (Math.random() - 0.5) * 0.05;
    slot.z = mouthWorld.z + (Math.random() - 0.5) * 0.08;
    slot.age = 0;
    slot.life = 3.2 + Math.random() * 2.2;
    slot.radius = 0.010 + Math.random() * 0.015;
    slot.wobblePhase = Math.random() * Math.PI * 2;
    slot.riseSpeed = 0.26 + Math.random() * 0.09;
  }

  function update(delta, foxPos) {
    const dt = Math.min(delta, 0.05);
    const fx = foxPos ? foxPos.x : 0;
    const fz = foxPos ? foxPos.z : 0;

    if (!centerInitialized) {
      schoolCenter.set(fx, 0, fz);
      centerInitialized = true;
    } else {
      // 狐狸走，鱼群中心柔和跟着走；狐狸停，鱼群继续绕着狐狸转圈
      schoolCenter.x = T.MathUtils.damp(schoolCenter.x, fx, 1.35, dt);
      schoolCenter.z = T.MathUtils.damp(schoolCenter.z, fz, 1.35, dt);
    }

    for (const f of swimmers) {
      const sp = f.spec;
      const cruiseSpeed = sp.length * sp.speedMult;
      const dAngle = sp.cw * (cruiseSpeed * dt / f.perimeter) * Math.PI * 2;
      f.angle += dAngle;
      f.bobTime += dt * sp.bobFreq;

      // 椭圆局部坐标 -> 旋转倾角 -> 叠加鱼群中心
      const lx = Math.cos(f.angle) * sp.rx;
      const lz = Math.sin(f.angle) * sp.rz;
      const cosT = Math.cos(sp.tilt);
      const sinT = Math.sin(sp.tilt);
      let wx = schoolCenter.x + lx * cosT - lz * sinT;
      let wz = schoolCenter.z + lx * sinT + lz * cosT;
      let wy = T.MathUtils.clamp(sp.height + Math.sin(f.bobTime * Math.PI * 2) * sp.bobAmp, 1.5, 4.0);

      // 避开狐狸（水平距离至少保持 4.5m）
      const dfx = wx - fx;
      const dfz = wz - fz;
      const dfDist = Math.hypot(dfx, dfz);
      if (dfDist < 4.5 && dfDist > 1e-4) {
        const push = (4.5 - dfDist) / dfDist;
        wx += dfx * push;
        wz += dfz * push;
      }

      // 避开龙椅区域（水平距离至少 3.2m 或高度在龙椅上方 2.4m 以上）
      const dtx = wx - THRONE_CENTER.x;
      const dtz = wz - THRONE_CENTER.z;
      const dtDist = Math.hypot(dtx, dtz);
      if (dtDist < 3.2 && wy < 2.5 && dtDist > 1e-4) {
        const push = (3.2 - dtDist) / dtDist;
        wx += dtx * push;
        wz += dtz * push;
      }

      desiredPos.set(wx, wy, wz);
      if (!f.initialized) {
        f.smoothPos.copy(desiredPos);
        f.prevPos.copy(desiredPos);
        f.initialized = true;
      } else {
        f.prevPos.copy(f.smoothPos);
        f.smoothPos.x = T.MathUtils.damp(f.smoothPos.x, desiredPos.x, 3.2, dt);
        f.smoothPos.y = T.MathUtils.damp(f.smoothPos.y, desiredPos.y, 3.2, dt);
        f.smoothPos.z = T.MathUtils.damp(f.smoothPos.z, desiredPos.z, 3.2, dt);
      }

      moveDir.subVectors(f.smoothPos, f.prevPos);
      if (moveDir.lengthSq() < 1e-7) {
        // 初始首帧使用轨道切线方向
        const tlx = -Math.sin(f.angle) * sp.rx * sp.cw;
        const tlz = Math.cos(f.angle) * sp.rz * sp.cw;
        moveDir.set(tlx * cosT - tlz * sinT, 0, tlx * sinT + tlz * cosT);
      }
      moveDir.normalize();

      const targetTurn = T.MathUtils.clamp(-sp.cw * 0.16, -0.26, 0.26);
      const targetBank = T.MathUtils.clamp(sp.cw * 0.18, -0.28, 0.28);
      f.smoothTurn = T.MathUtils.damp(f.smoothTurn, targetTurn, 3.5, dt);
      f.smoothBank = T.MathUtils.damp(f.smoothBank, targetBank, 3.5, dt);

      f.carrier.position.copy(f.smoothPos);
      lookMatrix.lookAt(f.smoothPos.clone().add(moveDir), f.smoothPos, upVec);
      targetQuat.setFromRotationMatrix(lookMatrix);
      bankQuat.setFromAxisAngle(zAxis, f.smoothBank);
      f.carrier.quaternion.slerp(targetQuat.multiply(bankQuat), 1 - Math.exp(-6.0 * dt));

      f.swimPhase += dt * Math.PI * 2 * sp.freq;
      f.swimUniforms.uSwimPhase.value = f.swimPhase;
      f.swimUniforms.uTurnBend.value = f.smoothTurn;

      f.bubbleTimer -= dt;
      if (f.bubbleTimer <= 0) {
        f.carrier.updateMatrixWorld(true);
        spawnBubbleAt(f.mouthAnchor);
        f.bubbleTimer = 1.0 + Math.random() * 1.2;
      }
    }

    let anyBubble = false;
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const b = bubbles[i];
      if (!b.active) {
        bubbleMesh.setMatrixAt(i, zeroMatrix);
        continue;
      }
      b.age += dt;
      const t = b.age / b.life;
      if (t >= 1.0) {
        b.active = false;
        bubbleMesh.setMatrixAt(i, zeroMatrix);
        continue;
      }
      anyBubble = true;
      b.y += b.riseSpeed * dt;
      b.x += Math.sin(b.age * 2.1 + b.wobblePhase) * 0.05 * dt;
      b.z += Math.cos(b.age * 1.8 + b.wobblePhase) * 0.05 * dt;

      const fadeScale = (1.0 - T.MathUtils.smoothstep(t, 0.72, 1.0));
      const r = b.radius * (1.0 + t * 0.35) * fadeScale;
      dummy.position.set(b.x, b.y, b.z);
      dummy.scale.setScalar(Math.max(0.0001, r));
      dummy.updateMatrix();
      bubbleMesh.setMatrixAt(i, dummy.matrix);
    }
    if (anyBubble || swimmers.length > 0) {
      bubbleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    root,
    load,
    cancel: load.cancel,
    isLoaded: () => loadedModel,
    count: () => swimmers.length,
    getPosition: () => swimmers[0]?.carrier.position ?? new T.Vector3(0, 2.5, -8),
    update,
  };
}
