// 《空水》龙椅 + 正面红漆金边台阶 + 座面三杯红/蓝/紫麻辣烫 + 分颜色 "E 吃" 交互（v11）：
// - 龙椅：public/models/龙椅.glb 置于 (0, 0, -35)，正面朝出生点 (+Z)，实测座面高 seatY ≈ 0.50m
// - 正面台阶：3 级（每级高 ~0.167m ≤ 0.2m，深 0.35m，宽 1.2m，顶阶与座面齐平），朱红漆 + 暗红漆槽 + 鎏金/亮金压边
// - 行走与防穿模：台阶两侧与座面边缘加隐形挡墙（仅留正中走道上下，绝不掉边、不插台阶/椅背/扶手），台阶换级带平滑斜坡缓冲
// - 空水和园林各自保留道具与进食交互。空水的三色路线由 cup-journey.js 管理。

import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from '../act-manager.js';
import { collectSceneTextures, cullRigidMeshesAfterFirstDraw, loadOriginalModel } from './source-gltf.js';
import { THRONE_CENTER } from './kongshui-mist.js';

const EAT_PROMPT_FRONT_RANGE = 2.0; // 龙椅正面台阶前 2 米内（含站在台阶/座面上）可触发提示

// 台阶几何尺寸（龙椅局部坐标，正面朝 +Z，龙椅本体 z ∈ [-0.422, +0.422]，宽 1.0m）
const STAIR_WIDTH = 1.20;
const STAIR_HALF_W = STAIR_WIDTH * 0.5; // 0.60m
const STEP_DEPTH = 0.35;
const TOP_LANDING_Z_MIN = 0.36; // 略微嵌入龙椅前缘下方，消除接缝
const TOP_LANDING_Z_MAX = 0.86; // 顶阶（与座面齐平，深 0.50m）
const STEP2_Z_MAX = TOP_LANDING_Z_MAX + STEP_DEPTH; // 1.21
const STEP1_Z_MAX = STEP2_Z_MAX + STEP_DEPTH;       // 1.56（最底一级前缘）

// 隐形挡墙边界（局部坐标）：收窄至正中安全走道，确保头/身/尾绝不滑落台阶边、不插进扶手或椅背
const OUTER_HALF_X = 0.96;
const OUTER_MIN_Z = -0.94;
const OUTER_MAX_Z = STEP1_Z_MAX + 0.04;
const STAIR_WALK_HALF_X = 0.28; // 台阶正中走道半宽（离两侧 0.60m 垂带留足 0.32m 机身余量，绝不掉边穿模）
const SEAT_WALK_HALF_X = 0.24;  // 座面正中站立半宽（避开左右龙雕扶手）
const SEAT_WALK_MIN_Z = 0.28;   // 椅背与中后杯前安全止步线

// 三杯等距排成齐整一行（offsetZ 统一 0.12，间隔 0.24m），与狐狸座面站位错开不重叠
const CUP_SPECS = [
  {
    id: 'red',
    label: '红色麻辣烫',
    file: 'models/麻辣烫red.glb',
    offsetX: -0.24,
    offsetZ: 0.12,
    standX: -0.14,
    standZ: 0.56,
  },
  {
    id: 'blue',
    label: '蓝色麻辣烫',
    file: 'models/麻辣烫blue.glb',
    offsetX: 0.00,
    offsetZ: 0.12,
    standX: 0.00,
    standZ: 0.56,
  },
  {
    id: 'purple',
    label: '紫色麻辣烫',
    file: 'models/麻辣烫purple.glb',
    offsetX: 0.24,
    offsetZ: 0.12,
    standX: 0.14,
    standZ: 0.56,
  },
];

// 与 龙椅.glb 完全一致的红漆金边材质（直接取自 龙椅.glb PBR baseColorFactor）
function buildImperialStairs(baseSeatY) {
  const stairsGroup = new T.Group();
  stairsGroup.name = '龙椅正面红漆金边台阶';

  const vermilionLacquer = new T.MeshStandardMaterial({
    color: new T.Color().setRGB(0.275, 0.014, 0.007),
    metalness: 0.06,
    roughness: 0.30,
  });
  const recessedLacquer = new T.MeshStandardMaterial({
    color: new T.Color().setRGB(0.100, 0.011, 0.006),
    metalness: 0.0,
    roughness: 0.40,
  });
  const gildedRelief = new T.MeshStandardMaterial({
    color: new T.Color().setRGB(0.708, 0.376, 0.058),
    metalness: 0.82,
    roughness: 0.29,
  });
  const polishedGold = new T.MeshStandardMaterial({
    color: new T.Color().setRGB(1.0, 0.680, 0.198),
    metalness: 0.78,
    roughness: 0.25,
  });

  const addBox = (w, h, d, x, y, z, mat) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    stairsGroup.add(mesh);
    return mesh;
  };

  const stepH = baseSeatY / 3;
  const steps = [
    { zMin: TOP_LANDING_Z_MIN, zMax: TOP_LANDING_Z_MAX, topY: baseSeatY },
    { zMin: TOP_LANDING_Z_MAX, zMax: STEP2_Z_MAX, topY: stepH * 2 },
    { zMin: STEP2_Z_MAX, zMax: STEP1_Z_MAX, topY: stepH },
  ];

  const innerW = STAIR_WIDTH - 0.14;
  for (const s of steps) {
    const depth = s.zMax - s.zMin;
    const zMid = (s.zMin + s.zMax) * 0.5;

    addBox(innerW, s.topY + 0.04, depth, 0, (s.topY - 0.04) * 0.5, zMid, vermilionLacquer);
    addBox(0.018, 0.004, depth - 0.04, -0.34, s.topY + 0.001, zMid, gildedRelief);
    addBox(0.018, 0.004, depth - 0.04,  0.34, s.topY + 0.001, zMid, gildedRelief);
    addBox(innerW + 0.01, 0.022, 0.028, 0, s.topY - 0.009, s.zMax - 0.008, polishedGold);

    const riserCenterY = s.topY - stepH * 0.5;
    addBox(innerW - 0.10, stepH * 0.56, 0.012, 0, riserCenterY, s.zMax + 0.002, recessedLacquer);
    addBox(innerW - 0.06, 0.012, 0.016, 0, s.topY - stepH * 0.18, s.zMax + 0.003, gildedRelief);
    addBox(innerW - 0.06, 0.012, 0.016, 0, s.topY - stepH * 0.82, s.zMax + 0.003, gildedRelief);
  }

  const cheekW = 0.075;
  for (const side of [-1, 1]) {
    const cx = side * (STAIR_HALF_W - cheekW * 0.5);
    for (const s of steps) {
      const depth = s.zMax - s.zMin + 0.02;
      const zMid = (s.zMin + s.zMax) * 0.5;
      const h = s.topY + 0.032;
      addBox(cheekW, h + 0.04, depth, cx, (h - 0.04) * 0.5, zMid, vermilionLacquer);
      addBox(cheekW + 0.008, 0.018, depth + 0.006, cx, h + 0.005, zMid, polishedGold);
      addBox(0.010, 0.020, depth - 0.04, cx + side * (cheekW * 0.5 + 0.002), s.topY * 0.55, zMid, gildedRelief);
    }
    const postH = stepH + 0.085;
    addBox(cheekW + 0.016, postH, cheekW + 0.016, cx, postH * 0.5, STEP1_Z_MAX + 0.01, vermilionLacquer);
    addBox(cheekW + 0.026, 0.024, cheekW + 0.026, cx, postH + 0.012, STEP1_Z_MAX + 0.01, polishedGold);
  }

  return stairsGroup;
}

export function createKongshuiThrone(scene, { player, isBusy, onStartEat, eatenCups = new Set(), center = THRONE_CENTER }) {
  const root = new T.Group();
  root.name = '龙椅、红漆金边台阶与三杯麻辣烫';
  root.position.set(center.x, 0, center.z);
  scene.add(root);

  const loader = new GLTFLoader();
  const BASE_SEAT_Y = 0.50;
  let seatY = BASE_SEAT_Y;
  let throneLoaded = false;
  let disposed = false;

  const stairs = buildImperialStairs(BASE_SEAT_Y);
  root.add(stairs);

  const cupEntries = CUP_SPECS.map((spec) => {
    const holder = new T.Group();
    holder.name = `麻辣烫-${spec.id}`;
    holder.position.set(spec.offsetX, seatY, spec.offsetZ);
    holder.visible = !eatenCups.has(spec.id);
    root.add(holder);

    const anchor = new T.Vector3(center.x + spec.offsetX, seatY, center.z + spec.offsetZ);
    const focus = new T.Vector3(center.x + spec.offsetX, seatY + 0.12, center.z + spec.offsetZ);
    const standPos = new T.Vector3(center.x + spec.standX, seatY, center.z + spec.standZ);

    return { spec, holder, anchor, focus, standPos, loaded: false };
  });

  function updateSeatHeight(y) {
    seatY = y;
    stairs.scale.y = seatY / BASE_SEAT_Y;
    for (const c of cupEntries) {
      c.holder.position.y = seatY;
      c.anchor.y = seatY;
      c.focus.y = seatY + 0.12;
      c.standPos.y = seatY;
    }
  }

  const loads = [];
  const throneLoad = loadOriginalModel({ original: '龙椅.glb', label: '龙椅' }, (gltf) => {
    const throne = gltf.scene;
    if (disposed) { disposeScene(throne); return; }
    throne.traverse((node) => {
      if (!node.isMesh) return;
      node.frustumCulled = false;
      node.castShadow = true;
      node.receiveShadow = true;
    });
    throne.updateMatrixWorld(true);

    const box = new T.Box3().setFromObject(throne);
    const centerX = (box.min.x + box.max.x) * 0.5;
    const centerZ = (box.min.z + box.max.z) * 0.5;
    throne.position.set(-centerX, -box.min.y, -centerZ);
    cullRigidMeshesAfterFirstDraw(throne);
    root.add(throne);
    root.updateMatrixWorld(true);
    throneLoaded = true;

    const ray = new T.Raycaster(
      new T.Vector3(center.x, 0.92, center.z + 0.14),
      new T.Vector3(0, -1, 0),
      0.01,
      0.90
    );
    const hits = ray.intersectObject(throne, true);
    if (hits.length > 0 && hits[0].point.y > 0.35 && hits[0].point.y < 0.70) {
      updateSeatHeight(hits[0].point.y);
    }
  }, loader);
  loads.push({ label: '龙椅', load: throneLoad });

  for (const entry of cupEntries) {
    if (eatenCups.has(entry.spec.id)) {
      entry.loaded = false;
      continue;
    }
    const fileName = entry.spec.file.replace(/^models\//, '');
    const cupLoad = loadOriginalModel({ original: fileName, label: entry.spec.label }, (gltf) => {
      const cup = gltf.scene;
      if (disposed) { disposeScene(cup); return; }
      cup.traverse((node) => {
        if (!node.isMesh) return;
        node.frustumCulled = false;
        node.castShadow = true;
        node.receiveShadow = true;
      });
      cup.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(cup);
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      cup.position.set(-cx, -box.min.y, -cz);
      cullRigidMeshesAfterFirstDraw(cup);
      entry.holder.add(cup);
      entry.holder.updateMatrixWorld(true);
      entry.loaded = true;
      entry.holder.visible = !eatenCups.has(entry.spec.id);
    }, new GLTFLoader());
    loads.push({ label: entry.spec.label, load: cupLoad });
  }

  let gpuReady = false;
  let gpuTextures = null;
  let gpuTextureIndex = 0;
  let gpuError = null;
  let wasContextLost = false;

  function isModelsReady() {
    return loads.every(({ load }) => load.ready);
  }

  function retryGpu() {
    gpuError = null;
    gpuReady = false;
    gpuTextures = null;
    gpuTextureIndex = 0;
  }

  function prepareGpu(renderer) {
    if (gpuReady) return true;
    if (!isModelsReady()) return false;
    if (renderer?.getContext?.()?.isContextLost?.()) {
      wasContextLost = true;
      gpuTextures = null;
      gpuTextureIndex = 0;
      gpuError = new Error('图形上下文已中断');
      return false;
    }
    if (wasContextLost) {
      wasContextLost = false;
      retryGpu();
    }
    if (gpuError) return false;
    if (!gpuTextures) {
      root.updateMatrixWorld(true);
      gpuTextures = renderer ? collectSceneTextures(root) : [];
    }
    if (renderer && gpuTextureIndex < gpuTextures.length) {
      const start = performance.now();
      while (gpuTextureIndex < gpuTextures.length) {
        try {
          renderer.initTexture(gpuTextures[gpuTextureIndex]);
        } catch (error) {
          console.error('龙椅贴图准备失败', error);
          gpuError = error;
          return false;
        }
        gpuTextureIndex++;
        if (performance.now() - start >= 4) return false;
      }
    }
    gpuTextures = null;
    gpuReady = true;
    return true;
  }

  // 平滑台阶高度查询：每级踏面保持平坦，换级边缘带 0.12m 柔和过渡防止脚掌瞬跳或悬空
  function groundHeight(x, z) {
    const lx = x - center.x;
    const lz = z - center.z;
    if (Math.abs(lx) > STAIR_HALF_W + 0.04) return 0;
    if (lz < -0.06 || lz > STEP1_Z_MAX + 0.06) return 0;

    const h1 = seatY / 3;
    const h2 = seatY * (2 / 3);
    const bevel = 0.06;

    if (lz <= TOP_LANDING_Z_MAX - bevel) return seatY;
    if (lz <= TOP_LANDING_Z_MAX + bevel) {
      const t = (lz - (TOP_LANDING_Z_MAX - bevel)) / (bevel * 2);
      return T.MathUtils.lerp(seatY, h2, T.MathUtils.smoothstep(t, 0, 1));
    }
    if (lz <= STEP2_Z_MAX - bevel) return h2;
    if (lz <= STEP2_Z_MAX + bevel) {
      const t = (lz - (STEP2_Z_MAX - bevel)) / (bevel * 2);
      return T.MathUtils.lerp(h2, h1, T.MathUtils.smoothstep(t, 0, 1));
    }
    if (lz <= STEP1_Z_MAX - bevel) return h1;
    const t = (lz - (STEP1_Z_MAX - bevel)) / (bevel * 2);
    return T.MathUtils.lerp(h1, 0, T.MathUtils.smoothstep(t, 0, 1));
  }

  function isOnStairs(position) {
    const lx = position.x - center.x;
    const lz = position.z - center.z;
    return Math.abs(lx) <= STAIR_HALF_W && lz >= TOP_LANDING_Z_MAX - 0.05 && lz <= STEP1_Z_MAX + 0.12;
  }

  function isInWalkCorridor(lx, lz) {
    if (lz > TOP_LANDING_Z_MIN && lz <= STEP1_Z_MAX + 0.02) {
      return Math.abs(lx) <= STAIR_WALK_HALF_X + 0.04;
    }
    if (lz >= SEAT_WALK_MIN_Z - 0.02 && lz <= TOP_LANDING_Z_MIN) {
      return Math.abs(lx) <= SEAT_WALK_HALF_X + 0.04;
    }
    return false;
  }

  // 隐形挡墙与实体防穿模：只能沿台阶正中上下，绝不滑下台阶侧面、绝不掉出座面、绝不穿进椅背/扶手
  function constrain(position, previous) {
    const lx = position.x - center.x;
    const lz = position.z - center.z;
    const px = (previous ? previous.x : position.x) - center.x;
    const pz = (previous ? previous.z : position.z) - center.z;

    const wasInside = isInWalkCorridor(px, pz);

    if (wasInside) {
      if (lz <= STEP1_Z_MAX) {
        if (lz < SEAT_WALK_MIN_Z) {
          position.z = center.z + SEAT_WALK_MIN_Z;
        }
        const curLz = position.z - center.z;
        const baseHalfX = curLz < TOP_LANDING_Z_MIN ? SEAT_WALK_HALF_X : STAIR_WALK_HALF_X;
        const heading = player?.actor?.rotation?.y ?? 0;
        const sideways = Math.abs(Math.sin(heading));
        const maxHalfX = Math.max(0.12, baseHalfX - sideways * (curLz < TOP_LANDING_Z_MIN ? 0.12 : 0.16));
        if (lx < -maxHalfX) position.x = center.x - maxHalfX;
        else if (lx > maxHalfX) position.x = center.x + maxHalfX;
      }
      return;
    }

    // 外围水面只允许从正面台阶正中入口踏上第一级台阶
    if (lx > -OUTER_HALF_X && lx < OUTER_HALF_X && lz > OUTER_MIN_Z && lz < OUTER_MAX_Z) {
      if (pz >= STEP1_Z_MAX - 0.06 && Math.abs(lx) <= STAIR_WALK_HALF_X) {
        return;
      }
      const dLeft  = lx - (-OUTER_HALF_X);
      const dRight = OUTER_HALF_X - lx;
      const dBack  = lz - OUTER_MIN_Z;
      const dFront = OUTER_MAX_Z - lz;
      const m = Math.min(dLeft, dRight, dBack, dFront);
      if (m === dFront)      position.z = center.z + OUTER_MAX_Z;
      else if (m === dBack)  position.z = center.z + OUTER_MIN_Z;
      else if (m === dLeft)  position.x = center.x - OUTER_HALF_X;
      else                   position.x = center.x + OUTER_HALF_X;
    }
  }

  function finishEatCup(id) {
    eatenCups.add(id);
    const entry = cupEntries.find((c) => c.spec.id === id);
    if (entry) entry.holder.visible = false;
  }

  const interactions = cupEntries.map((entry) => {
    function available() {
      if (!isModelsReady() || !gpuReady || !entry.loaded || isBusy() || eatenCups.has(entry.spec.id) || !entry.holder.visible) return false;
      const lx = player.position.x - center.x;
      const lz = player.position.z - center.z;
      if (lz < SEAT_WALK_MIN_Z || (lz < STEP1_Z_MAX && Math.abs(lx) > STAIR_WALK_HALF_X)) return false;
      const distFromStairFront = Math.hypot(
        Math.max(0, Math.abs(lx) - STAIR_HALF_W),
        Math.max(0, lz - STEP1_Z_MAX)
      );
      return distFromStairFront <= EAT_PROMPT_FRONT_RANGE;
    }

    return {
      label: entry.spec.label,
      anchor: entry.anchor,
      focus: entry.focus,
      blockers: [],
      available,
      activate() {
        if (available()) onStartEat(entry);
      },
    };
  });

  return {
    root,
    interactions,
    groundHeight,
    isOnStairs,
    constrain,
    finishEatCup,
    getSeatY: () => seatY,
    getStairFrontZ: () => center.z + STEP1_Z_MAX,
    getTopLandingZ: () => center.z + TOP_LANDING_Z_MAX - 0.14,
    getCupEntry: (id) => cupEntries.find((c) => c.spec.id === id) || null,
    isLoaded: () => throneLoaded,
    isReady: isModelsReady,
    prepareGpu,
    getGpuError: () => gpuError,
    retryGpu,
    loads,
    getEaten: () => [...eatenCups],
    dispose() {
      disposed = true;
      for (const { load } of loads) load.cancel?.();
    },
  };
}
