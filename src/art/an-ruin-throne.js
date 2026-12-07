// 终幕《岸》可进入的原版 破损老屋.glb + 工具箱喷涌精细土豆（零穿模）+ 老屋下沉入土 + 王座从地底升起（配贴地原版空水风起云涌气流）
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from '../act-manager.js';
import { seeded } from './coast-atmosphere.js';
import { createKongshuiThrone } from './kongshui-throne.js';
import { createGardenEatAnimation, GARDEN_EAT_DURATION } from './garden-fox-eat.js';
import { steerFox } from './fox-steering.js';
import { carveRuinModelGeometry, createHighResPotatoAssets } from './an-terrain.js';
import { loadOriginalModel, prepareModels } from './source-gltf.js';

export const RUIN_CENTER = { x: -6.8, z: -12.8 };
const THRONE_PREFETCH_RADIUS = 11.5;
const shortestAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// 复用《空水》原版风起云涌贴水面薄雾流着色器（通透柔和白银气流，并用 44×44 细分贴合倾斜沙滩，彻底消除平切假感）
const surgeVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const surgeFragment = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uLayerAlpha;
  uniform float uLayerPhase;
  uniform float uSpeed;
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
      p = p * 2.03 + vec2(4.1, 2.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = (vUv * 2.0 - 1.0) * 32.0;
    float r = length(p);
    if (r > 32.0 || r < 0.45) discard;

    float ang = atan(p.y, p.x);
    vec2 dir = p / max(r, 0.001);

    float wavePhase = r * 0.28 - uTime * (uSpeed * 0.42) + uLayerPhase;
    float surge = 0.50 + 0.50 * sin(wavePhase);
    float surgeEnvelope = mix(0.45, 1.0, surge * surge);

    float radialScroll = r * 0.14 - uTime * (uSpeed * 0.14) + uLayerPhase;
    vec2 wispCoordA = vec2(dir.x * 3.8 + radialScroll * 0.35, dir.y * 3.8 - radialScroll * 0.25);
    vec2 wispCoordB = vec2(cos(ang * 2.0) * 2.2 + radialScroll, sin(ang * 2.0) * 2.2 + radialScroll * 0.6);

    float nA = fbm(wispCoordA + vec2(radialScroll * 0.55));
    float nB = fbm(wispCoordB + vec2(nA * 1.4));
    float wisps = smoothstep(0.36, 0.78, nA * 0.55 + nB * 0.45);
    float fineWisps = smoothstep(0.48, 0.84, nB);

    float innerClear = smoothstep(0.65, 2.2, r);
    float radialFalloff = (1.0 - smoothstep(5.5, 30.0, r)) * (0.45 + 0.55 * (1.0 - smoothstep(2.0, 16.0, r)));

    float alpha = (wisps * 0.75 + fineWisps * 0.35) * surgeEnvelope * innerClear * radialFalloff * uLayerAlpha;
    if (alpha < 0.004) discard;

    // 与《空水》原版完全一致的柔润淡白气流色（绝非暗灰死硬色块）
    vec3 mistCol = pow(vec3(0.84, 0.87, 0.90), vec3(2.2));
    gl_FragColor = vec4(mistCol, clamp(alpha, 0.0, 0.26));
  }
`;

function createTerrainHuggingKongshuiMist(scene, cx, cz, ground) {
  const group = new T.Group();
  group.name = '龙椅原版贴地风起云涌气流';

  const layers = [
    { yOff: 0.20, alpha: 0.24, speed: 1.55, phase: 0.0 },
    { yOff: 0.50, alpha: 0.17, speed: 1.25, phase: 2.1 },
    { yOff: 0.86, alpha: 0.11, speed: 1.80, phase: 4.3 },
  ];

  const layerMats = [];
  for (const l of layers) {
    const geo = new T.PlaneGeometry(64, 64, 44, 44);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      const gy = Math.max(0.02, ground(wx, wz));
      pos.setY(i, gy + l.yOff);
    }
    geo.computeBoundingSphere();

    const mat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLayerAlpha: { value: l.alpha },
        uLayerPhase: { value: l.phase },
        uSpeed: { value: l.speed },
      },
      vertexShader: surgeVertex,
      fragmentShader: surgeFragment,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.NormalBlending,
    });
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(cx, 0, cz);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    group.add(mesh);
    layerMats.push(mat);
  }

  scene.add(group);
  return {
    group,
    update(dt) {
      for (const m of layerMats) m.uniforms.uTime.value += dt;
    },
  };
}

export function createAnRuinThrone(scene, context, { ground, replaceThrone = false }) {
  const { player, hud, renderer, reducedMotion, cupJourney, goTo } = context;
  const cx = RUIN_CENTER.x;
  const cz = RUIN_CENTER.z;
  const baseY = ground(cx, cz);

  // 1. 直接使用用户原版 破损老屋.glb（镂空朝向 +Z 的门洞与内部地板，完全可自由走进屋内）
  const ruinGroup = new T.Group();
  ruinGroup.name = '可进入的原版破损老屋';
  ruinGroup.position.set(cx, baseY, cz);
  scene.add(ruinGroup);

  const RUIN_HALF_X = 3.5;
  const RUIN_HALF_Z = 3.2;
  const DOOR_HALF_W = 1.65;
  // 按 破损老屋.glb 真实包围盒（worldX ∈ [-11.01, -2.59], worldZ ∈ [-16.56, -9.04]）补全三面实墙与门洞两侧碰撞
  // 真门洞位于南墙 x ∈ [-8.26, -5.34]，保留 x ∈ [-8.10, -5.50]（宽 2.6m）畅通；老屋下沉后自动失效
  const wallColliders = [
    { minX: -11.45, maxX: -2.15, minZ: -17.00, maxZ: -16.05 }, // 北背墙 (实墙 z=-16.56)
    { minX: -11.45, maxX: -10.50, minZ: -17.00, maxZ: -8.55 }, // 西实墙 (实墙 x=-11.01)
    { minX: -3.10, maxX: -2.15, minZ: -17.00, maxZ: -8.55 },   // 东实墙 (实墙 x=-2.59)
    { minX: -11.45, maxX: -8.10, minZ: -9.55, maxZ: -8.55 },   // 南墙西侧 (实墙 z=-9.04)
    { minX: -5.50, maxX: -2.15, minZ: -9.55, maxZ: -8.55 },    // 南墙东侧 (实墙 z=-9.04)
  ];
  const cornerColliders = [
    { x: cx - 4.21, z: cz - 3.76, r: 0.55 },
    { x: cx + 4.21, z: cz - 3.76, r: 0.55 },
    { x: cx - 4.21, z: cz + 3.76, r: 0.55 },
    { x: cx + 4.21, z: cz + 3.76, r: 0.55 },
  ];

  let disposed = false;
  const loads = [];

  const ruinLoad = loadOriginalModel({ original: '破损老屋.glb', label: '老屋' }, (gltf) => {
    if (disposed) { disposeScene(gltf.scene); return; }
    const model = gltf.scene;
    model.name = '原版破损老屋模型';
    // 破损老屋本身内部就是中空的，仅在正面 +Z 底层整齐开出宽敞门洞（绝不切碎屋顶！）
    carveRuinModelGeometry(model, (lx, ly, lz) => {
      return lz > 0.22 && Math.abs(lx) < 0.17 && ly < 0.29;
    });
    model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    model.scale.setScalar(8.6);
    model.position.set(0, -0.16, 0);
    model.updateMatrixWorld(true);
    ruinGroup.add(model);
    ruinGroup.updateMatrixWorld(true);
  }, new GLTFLoader());
  loads.push({ label: '老屋', load: ruinLoad });

  // 2. 屋内的原版园丁工具箱（工具箱.glb + 真实 LidPivot 开盖动画）
  const BOX_WORLD = new T.Vector3(cx, baseY + 0.02, cz - 0.35);
  let lid = null, closedQuat = null, openQuat = null, boxModel = null;

  const toolboxLoad = loadOriginalModel({ original: '工具箱.glb', label: '工具箱' }, (gltf) => {
    if (disposed) { disposeScene(gltf.scene); return; }
    const box = gltf.scene;
    box.name = '破旧老屋里的工具箱';
    box.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = true; o.receiveShadow = true; } });
    box.position.set(0, 0.02, -0.35);
    box.rotation.y = 0.25;
    box.scale.setScalar(1.85);
    box.updateMatrixWorld(true);
    ruinGroup.add(box);
    ruinGroup.updateMatrixWorld(true);
    boxModel = box;

    const clip = gltf.animations?.find((a) => a.name === 'Open_Close_Lid');
    const lidNode = box.getObjectByName('LidPivot');
    const track = clip?.tracks?.find((t) => t.name === 'LidPivot.quaternion');
    if (lidNode && track) {
      closedQuat = lidNode.quaternion.clone();
      openQuat = closedQuat.clone();
      const cand = closedQuat.clone();
      for (let i = 0; i < track.values.length; i += 4) {
        cand.fromArray(track.values, i);
        if (closedQuat.angleTo(cand) > closedQuat.angleTo(openQuat)) openQuat.copy(cand);
      }
      lid = lidNode;
    }
  }, new GLTFLoader());
  loads.push({ label: '工具箱', load: toolboxLoad });

  // 3. 工具箱喷涌出来的 96 颗精细光滑土豆（高模 + 512 贴图 + 完整防穿模物理：墙面/狐狸/王座/土豆互相分离）
  const POTATO_COUNT = 96;
  const { geometry: pGeo, material: pMat } = createHighResPotatoAssets();
  const burstMesh = new T.InstancedMesh(pGeo, pMat, POTATO_COUNT);
  burstMesh.name = '工具箱喷涌的精细土豆群';
  burstMesh.castShadow = true;
  burstMesh.receiveShadow = true;
  burstMesh.visible = false;
  burstMesh.frustumCulled = false;
  scene.add(burstMesh);

  const pSeed = seeded(99317);
  const potatoes = Array.from({ length: POTATO_COUNT }, (_, i) => {
    const ang = pSeed() * Math.PI * 2;
    const spd = 1.5 + pSeed() * 3.4;
    const sc = 0.72 + pSeed() * 0.48;
    return {
      delay: (i / POTATO_COUNT) * 1.55 + pSeed() * 0.10,
      active: false,
      x: BOX_WORLD.x,
      y: BOX_WORLD.y + 0.25,
      z: BOX_WORLD.z,
      vx: Math.cos(ang) * spd,
      vy: 4.3 + pSeed() * 3.9,
      vz: Math.sin(ang) * spd,
      rx: pSeed() * 6,
      ry: pSeed() * 6,
      rz: pSeed() * 6,
      vrx: (pSeed() - 0.5) * 9,
      vry: (pSeed() - 0.5) * 9,
      sc,
      radius: 0.145 * sc,
      bounces: 0,
    };
  });

  // 4. 从地底升起的龙椅王座 + 贴地原版空水风起云涌气流（仅摆放剩余未吃麻辣烫）
  const throneContainer = new T.Group();
  throneContainer.name = '升起的龙椅王座容器';
  throneContainer.visible = false;
  scene.add(throneContainer);

  const eating = createGardenEatAnimation(reducedMotion);
  let meal = null;

  const throneEaten = new Set(cupJourney?.eatenCups ?? []);
  let throne = null;
  let throneRisingStarted = false;
  let riseElapsed = 0;
  let loadingThroneNotice = false;

  function ensureThrone() {
    if (replaceThrone || throne || disposed) return throne;
    throne = createKongshuiThrone(throneContainer, {
      center: new T.Vector3(cx, 0, cz),
      player,
      eatenCups: throneEaten,
      isBusy: () => Boolean(phase !== 'throne_ready' || meal),
      onStartEat(entry) {
        if (phase !== 'throne_ready' || !throne?.isLoaded() || !entry.loaded) return;
        const waypoints = [];
        const { x, z } = player.position;
        if (z > throne.getStairFrontZ() || Math.abs(x - cx) > 0.22) {
          waypoints.push([cx, Math.max(z, throne.getStairFrontZ() + 0.19)]);
          waypoints.push([cx, throne.getStairFrontZ() + 0.18]);
        }
        if (z > throne.getTopLandingZ()) waypoints.push([cx, throne.getTopLandingZ()]);
        waypoints.push([entry.standPos.x, entry.standPos.z]);
        meal = { phase: 'walk', time: 0, entry, waypoints, index: 0 };
        player.enabled = false;
        player.clearInput();
        hud?.setInteraction(null);
      },
    });
    return throne;
  }

  const cupInteractions = replaceThrone ? [] : [0, 1, 2].map((index) => {
    const worldFocus = new T.Vector3();
    return {
      get label() { return throne?.interactions[index]?.label ?? ''; },
      get anchor() { return throne?.interactions[index]?.anchor ?? BOX_WORLD; },
      get focus() {
        const focus = throne?.interactions[index]?.focus;
        if (!focus) return BOX_WORLD;
        // The shared throne returns flat-ground coordinates. Its parent in 岸
        // is raised to the dune height, so aim at the visible cup, not below it.
        worldFocus.copy(focus);
        worldFocus.y += throneContainer.position.y;
        return worldFocus;
      },
      blockers: [],
      available: () => Boolean(throne?.interactions[index]?.available()),
      activate() { throne?.interactions[index]?.activate(); },
    };
  });

  const THRONE_HIDDEN_OFFSET = -5.5;
  throneContainer.position.y = baseY + THRONE_HIDDEN_OFFSET;

  // 原版空水风起云涌气流（贴合海滩斜坡起伏）
  const mist = createTerrainHuggingKongshuiMist(scene, cx, cz, ground);
  mist.group.visible = false;

  const riseGlow = new T.PointLight('#ffd69e', 0, 12, 1.5);
  riseGlow.position.set(cx, baseY + 1.2, cz);
  scene.add(riseGlow);

  let phase = 'idle';
  let timer = 0;
  let openFromYaw = 0;
  let openDeltaYaw = 0;
  const dummy = new T.Object3D();

  const openToolboxInteraction = {
    label: '打开工具箱',
    anchor: BOX_WORLD.clone(),
    focus: BOX_WORLD.clone().add(new T.Vector3(0, 0.25, 0)),
    blockers: [],
    available: () => phase === 'idle' && Boolean(boxModel)
      && Math.hypot(player.position.x - BOX_WORLD.x, player.position.z - BOX_WORLD.z) <= 2.3,
    activate() {
      if (!openToolboxInteraction.available()) return;
      ensureThrone();
      phase = 'opening';
      timer = 0;
      if (player?.actor) {
        openFromYaw = player.actor.rotation.y;
        const target = Math.atan2(player.position.x - BOX_WORLD.x, player.position.z - BOX_WORLD.z);
        openDeltaYaw = shortestAngle(target - openFromYaw);
      }
      burstMesh.visible = true;
    },
  };

  let potatoesSettled = false;

  function updatePotatoes(dt, elapsed) {
    const wallsActive = phase === 'opening' || phase === 'erupting';
    const throneActive = phase === 'sinking_rising' || phase === 'throne_ready';
    if (potatoesSettled && phase === 'throne_ready') {
      let disturbed = false;
      for (let i = 0; i < POTATO_COUNT; i++) {
        const p = potatoes[i];
        const d = Math.hypot(p.x - player.position.x, p.z - player.position.z);
        if (d < 0.72 + p.radius) { disturbed = true; break; }
      }
      if (!disturbed) return;
      potatoesSettled = false;
    }
    let anyMoving = false;

    for (let i = 0; i < POTATO_COUNT; i++) {
      const p = potatoes[i];
      if (elapsed < p.delay) continue;
      if (!p.active) {
        p.active = true;
        p.x = BOX_WORLD.x + (pSeed() - 0.5) * 0.22;
        p.y = BOX_WORLD.y + 0.30;
        p.z = BOX_WORLD.z + (pSeed() - 0.5) * 0.22;
      }

      p.vy -= 13.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;

      // 1. 地面精确支撑（不陷地）
      const floorY = ground(p.x, p.z) + p.radius * 0.85;
      if (p.y < floorY) {
        p.y = floorY;
        if (Math.abs(p.vy) > 0.7 && p.bounces < 3) {
          p.vy = -p.vy * 0.40;
          p.vx *= 0.65;
          p.vz *= 0.65;
          p.bounces++;
        } else {
          p.vy = 0;
          p.vx *= Math.max(0, 1 - dt * 5.2);
          p.vz *= Math.max(0, 1 - dt * 5.2);
          p.vrx *= Math.max(0, 1 - dt * 6);
          p.vry *= Math.max(0, 1 - dt * 6);
        }
      }

      // 2. 老屋未下沉前，土豆碰到老屋墙体自动反弹不穿墙
      if (wallsActive) {
        const minX = cx - RUIN_HALF_X + 0.35 + p.radius;
        const maxX = cx + RUIN_HALF_X - 0.35 - p.radius;
        const minZ = cz - RUIN_HALF_Z + 0.35 + p.radius;
        const maxZ = cz + RUIN_HALF_Z - 0.35 - p.radius;
        if (p.x < minX) { p.x = minX; p.vx = Math.abs(p.vx) * 0.45; }
        else if (p.x > maxX) { p.x = maxX; p.vx = -Math.abs(p.vx) * 0.45; }
        if (p.z < minZ) { p.z = minZ; p.vz = Math.abs(p.vz) * 0.45; }
        else if (p.z > maxZ && Math.abs(p.x - cx) > DOOR_HALF_W - 0.25) {
          p.z = maxZ; p.vz = -Math.abs(p.vz) * 0.45;
        }
      }

      // 3. 狐狸身体防穿模：土豆滚到狐狸脚边自然弹开，绝不穿过狐狸身体
      const fx = p.x - player.position.x;
      const fz = p.z - player.position.z;
      const fd = Math.hypot(fx, fz);
      const foxMinDist = 0.68 + p.radius;
      if (fd < foxMinDist && fd > 1e-4 && p.y < player.position.y + 0.9) {
        const nx = fx / fd, nz = fz / fd;
        p.x = player.position.x + nx * foxMinDist;
        p.z = player.position.z + nz * foxMinDist;
        p.vx += nx * 0.9;
        p.vz += nz * 0.9;
      }

      // 4. 王座升起后：土豆自动推离龙椅与台阶范围，绝不穿进王座模型里
      if (throneActive) {
        const lx = p.x - cx;
        const lz = p.z - cz;
        const halfW = 1.25 + p.radius;
        const minTz = -1.15 - p.radius;
        const maxTz = 1.85 + p.radius;
        if (Math.abs(lx) < halfW && lz > minTz && lz < maxTz) {
          const dL = lx + halfW, dR = halfW - lx, dB = lz - minTz, dF = maxTz - lz;
          const m = Math.min(dL, dR, dB, dF);
          if (m === dL) { p.x = cx - halfW; p.vx = -Math.abs(p.vx) - 0.6; }
          else if (m === dR) { p.x = cx + halfW; p.vx = Math.abs(p.vx) + 0.6; }
          else if (m === dB) { p.z = cz + minTz; p.vz = -Math.abs(p.vz) - 0.6; }
          else { p.z = cz + maxTz; p.vz = Math.abs(p.vz) + 0.6; }
        }
      }
    }

    // 5. 土豆之间相互排斥分离（落地后彼此靠拢成堆但不互相穿透重叠）
    for (let i = 0; i < POTATO_COUNT; i++) {
      const a = potatoes[i];
      if (!a.active) continue;
      for (let j = i + 1; j < POTATO_COUNT; j++) {
        const b = potatoes[j];
        if (!b.active) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const minD = (a.radius + b.radius) * 0.95;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < minD * minD && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (minD - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.x -= nx * push; a.z -= nz * push;
          b.x += nx * push; b.z += nz * push;
        }
      }
    }

    // 写入矩阵
    for (let i = 0; i < POTATO_COUNT; i++) {
      const p = potatoes[i];
      if (!p.active) {
        dummy.position.set(BOX_WORLD.x, BOX_WORLD.y - 5, BOX_WORLD.z);
        dummy.scale.setScalar(0.001);
      } else {
        p.y = Math.max(p.y, ground(p.x, p.z) + p.radius * 0.85);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.rx, p.ry, p.rz);
        dummy.scale.setScalar(p.sc);
      }
      if (!p.active || Math.abs(p.vx) > 0.01 || Math.abs(p.vy) > 0.01 || Math.abs(p.vz) > 0.01) anyMoving = true;
      dummy.updateMatrix();
      burstMesh.setMatrixAt(i, dummy.matrix);
    }
    burstMesh.instanceMatrix.needsUpdate = true;
    if (phase === 'throne_ready' && !anyMoving) potatoesSettled = true;
  }

  function stepMeal(dt, realStep = dt) {
    meal.time += meal.phase === 'eat' ? realStep : dt;
    let speed = 0, eatPose = null;
    const { entry } = meal;
    if (meal.phase === 'walk') {
      const [wx, wz] = meal.waypoints[meal.index];
      const dx = wx - player.position.x;
      const dz = wz - player.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.02) {
        player.position.x = wx;
        player.position.z = wz;
        if (++meal.index === meal.waypoints.length) {
          eating.prepare(entry, player.position, player.actor);
          meal.phase = 'eat';
          meal.time = 0;
        }
      } else {
        speed = throne.isOnStairs(player.position) ? 0.50 : player.walkSpeed * 0.72;
        player.actor.rotation.y = steerFox(player.actor.rotation.y, Math.atan2(-dx, -dz), dt);
        const step = Math.min(dist, speed * dt);
        player.position.x += (dx / dist) * step;
        player.position.z += (dz / dist) * step;
      }
    } else {
      const desired = Math.atan2(player.position.x - entry.anchor.x, player.position.z - entry.anchor.z);
      player.actor.rotation.y = steerFox(player.actor.rotation.y, desired, dt);
      eatPose = eating.sample(meal.time);
      if (meal.time >= GARDEN_EAT_DURATION) {
        const cupId = entry.spec.id;
        const destination = cupJourney?.select(cupId, 'an');
        if (destination) throne.finishEatCup(cupId);
        meal = null;
        eatPose = null;
        player.enabled = true;
        if (destination) goTo?.(destination);
        return { speed: 0, eatPose: null };
      }
    }
    player.position.y = groundHeight(player.position.x, player.position.z);
    player.actor.position.copy(player.position);
    player.updateCamera(dt);
    return { speed, eatPose };
  }

  function groundHeight(x, z) {
    const base = ground(x, z);
    if (phase === 'throne_ready' && throne) {
      const th = throne.groundHeight(x, z);
      if (th > 0) return baseY + th;
    }
    return base;
  }

  function constrain(position, previous) {
    if (phase === 'idle' || phase === 'opening' || phase === 'erupting') {
      for (const c of cornerColliders) {
        const dx = position.x - c.x;
        const dz = position.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d < c.r && d > 1e-4) {
          position.x = c.x + (dx / d) * c.r;
          position.z = c.z + (dz / d) * c.r;
        }
      }
      for (const b of wallColliders) {
        if (position.x > b.minX && position.x < b.maxX && position.z > b.minZ && position.z < b.maxZ) {
          const dL = position.x - b.minX;
          const dR = b.maxX - position.x;
          const dN = position.z - b.minZ;
          const dS = b.maxZ - position.z;
          const m = Math.min(dL, dR, dN, dS);
          if (m === dL) position.x = b.minX;
          else if (m === dR) position.x = b.maxX;
          else if (m === dN) position.z = b.minZ;
          else position.z = b.maxZ;
        }
      }
    } else if (phase === 'throne_ready') {
      throne?.constrain(position, previous);
    }
  }

  function update(dt, active, frameSeconds = dt) {
    const realStep = Math.min(Math.max(frameSeconds, dt), 0.5);
    if (mist.group.visible) mist.update(dt);

    // 仅在需要龙椅的分支且玩家接近旧屋时预取 ~55 MB 龙椅；回岛门分支绝不请求
    if (!replaceThrone && !throne && phase === 'idle' && player?.position) {
      if (Math.hypot(player.position.x - cx, player.position.z - cz) <= THRONE_PREFETCH_RADIUS) {
        ensureThrone();
      }
    }

    if (phase === 'opening') {
      timer += dt;
      if (player?.actor) {
        const k = T.MathUtils.smootherstep(timer, 0, 0.32);
        player.actor.rotation.y = openFromYaw + openDeltaYaw * k;
      }
      if (lid && closedQuat && openQuat) {
        lid.quaternion.slerpQuaternions(closedQuat, openQuat, T.MathUtils.smootherstep(timer, 0, 0.55));
      }
      updatePotatoes(dt, Math.max(0, timer - 0.20));
      if (timer >= 0.60) phase = 'erupting';
    } else if (phase === 'erupting') {
      timer += dt;
      updatePotatoes(dt, timer - 0.20);
      if (timer >= 2.2) {
        phase = 'sinking_rising';
        throneRisingStarted = false;
        riseElapsed = 0;
        throneContainer.visible = false;
        mist.group.visible = true;
        ensureThrone();
      }
    } else if (phase === 'sinking_rising') {
      timer += dt;
      updatePotatoes(dt, timer - 0.20);
      const seqT = timer - 2.2;

      const sinkP = T.MathUtils.clamp(seqT / 2.4, 0, 1);
      const sinkEase = sinkP * sinkP;
      const shakeAmp = (1 - sinkP) * 0.14;
      ruinGroup.position.set(
        cx + Math.sin(seqT * 52) * shakeAmp,
        baseY - sinkEase * 7.6,
        cz + Math.cos(seqT * 46) * shakeAmp
      );
      if (sinkP >= 1) ruinGroup.visible = false;

      if (seqT >= 1.0) {
        if (replaceThrone) {
          riseElapsed += dt;
        } else {
          ensureThrone();
          if (!throneRisingStarted) {
            const modelsReady = throne && prepareModels(hud, throne.loads);
            const gpuReady = modelsReady && throne.prepareGpu(renderer);
            if (gpuReady) {
              throneRisingStarted = true;
              throneContainer.visible = true;
              throneContainer.updateMatrixWorld(true);
              if (loadingThroneNotice) {
                hud?.setSceneLoading(null);
                loadingThroneNotice = false;
              }
            } else {
              if (modelsReady && throne?.getGpuError?.()) {
                console.warn('[an-ruin-throne] throne GPU prepare failed', throne.getGpuError());
                hud?.setSceneLoading('加载失败，请重试。', throne.retryGpu);
              }
              loadingThroneNotice = true;
            }
          }
          if (throneRisingStarted) {
            riseElapsed += dt;
          }
        }
      }

      const riseP = T.MathUtils.clamp(riseElapsed / 2.6, 0, 1);
      const riseEase = 1 - (1 - riseP) ** 3;
      throneContainer.position.y = baseY + T.MathUtils.lerp(THRONE_HIDDEN_OFFSET, 0, riseEase);
      riseGlow.intensity = Math.sin(riseP * Math.PI) * 3.8;

      if (riseP > 0.1 && riseP < 0.95) {
        const dx = player.position.x - cx;
        const dz = player.position.z - cz;
        if (Math.abs(dx) < 1.3 && dz > -1.2 && dz < 2.2) {
          player.position.z = T.MathUtils.damp(player.position.z, cz + 2.4, 4.5, dt);
        }
      }

      if (sinkP >= 1 && riseP >= 1) {
        throneContainer.position.y = baseY;
        riseGlow.intensity = 0;
        phase = 'throne_ready';
      }
    } else if (phase === 'throne_ready') {
      timer += dt;
      updatePotatoes(dt, timer - 0.20);
      if (active && meal) return stepMeal(dt, realStep);
    }

    return null;
  }

  return {
    interactions: [openToolboxInteraction, ...cupInteractions],
    loads,
    groundHeight,
    constrain,
    update,
    get busy() { return Boolean(meal); },
    getPhase: () => phase,
    isThroneRequested: () => Boolean(throne),
    isThroneReady: () => Boolean(throne?.isReady?.()),
    triggerOpen: () => {
      if (phase === 'idle') {
        ensureThrone();
        phase = 'opening';
        timer = 0;
        burstMesh.visible = true;
      }
    },
    dispose() {
      disposed = true;
      for (const { load } of loads) load.cancel?.();
      if (loadingThroneNotice) hud?.setSceneLoading(null);
      throne?.dispose();
    },
  };
}
