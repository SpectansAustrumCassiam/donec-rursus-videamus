// 终幕《岸》彩蛋模块：
// 仅当玩家选择红色麻辣烫作为最后一杯进入（或通过 ?act=an_egg 预览）时出现：
// 1. 沙滩开阔处出现绿色按钮（public/models/绿色按钮.glb），走近按 E 触发“狐狸俯身按下 + 按钮下陷闪光回弹”动画
// 2. 天空高处掉下一颗巨大的钢蛋（public/models/钢蛋.glb，高约 4.5m）砸落到沙滩并激起沙尘
// 3. 钢蛋落地后静静矗立，等待玩家走近（4.2m 内）才剧烈震动裂解成金属碎片，在原地化作第一幕小岛最初的那扇门（createDoor）
// 4. 走近按 E 开门并穿过，回到第一幕小岛（island）形成首尾闭环

import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDoor } from './door.js';
import { loadOriginalModel } from './source-gltf.js';

const BUTTON_POS = { x: -1.6, z: 2.2 };
const EGG_LAND_POS = { x: -0.6, z: -3.2 };
const EGG_START_Y = 42.0;
const EGG_SCALE = 9.0; // 原始高 0.5m -> 放大至 4.5m 巨大钢蛋
const BUTTON_SCALE = 12.0; // 原始宽 0.05m -> 放大至 0.60m 清晰可按的绿色按钮
const EGG_APPROACH_DIST = 4.2;

export function createAnEasterEgg(scene, { ground, player, goTo, enabled = false }) {

  const buttonGroup = new T.Group();
  buttonGroup.name = '彩蛋绿色按钮';
  const btnY = ground(BUTTON_POS.x, BUTTON_POS.z);
  buttonGroup.position.set(BUTTON_POS.x, btnY, BUTTON_POS.z);
  buttonGroup.visible = enabled;
  scene.add(buttonGroup);

  // 按下按钮时的绿色触发微光
  const btnPulse = new T.PointLight('#5cff8a', 0, 4.5, 1.8);
  btnPulse.position.set(0, 0.32, 0);
  buttonGroup.add(btnPulse);

  const eggGroup = new T.Group();
  eggGroup.name = '天降巨大钢蛋';
  const landY = ground(EGG_LAND_POS.x, EGG_LAND_POS.z);
  eggGroup.position.set(EGG_LAND_POS.x, EGG_START_Y, EGG_LAND_POS.z);
  eggGroup.visible = false;
  scene.add(eggGroup);

  // 第一幕小岛最开始的那扇门（放在独立容器 doorHolder 内控制显隐）
  const doorHolder = new T.Group();
  doorHolder.name = '小岛最初的那扇门容器';
  doorHolder.visible = false;
  scene.add(doorHolder);
  const door = createDoor(doorHolder, EGG_LAND_POS.x, landY, EGG_LAND_POS.z);

  // 钢蛋解体金属碎片粒子（48 块旋转飞散渐隐）
  const SHARD_COUNT = 48;
  const shardGeo = new T.OctahedronGeometry(0.18, 0);
  const shardMat = new T.MeshStandardMaterial({
    color: '#c9d2dc',
    metalness: 0.88,
    roughness: 0.24,
    emissive: '#ffd59c',
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 1,
  });
  const shardMesh = new T.InstancedMesh(shardGeo, shardMat, SHARD_COUNT);
  shardMesh.visible = false;
  shardMesh.frustumCulled = false;
  scene.add(shardMesh);

  const shards = Array.from({ length: SHARD_COUNT }, (_, i) => {
    const a = (i / SHARD_COUNT) * Math.PI * 2 + (i % 5) * 0.3;
    const h = 0.4 + ((i * 37) % 100) / 100 * 3.6;
    const r = 0.4 + ((i * 53) % 100) / 100 * 1.1;
    return {
      x0: EGG_LAND_POS.x + Math.cos(a) * r,
      y0: landY + h,
      z0: EGG_LAND_POS.z + Math.sin(a) * r,
      vx: Math.cos(a) * (2.6 + (i % 4) * 0.9),
      vy: 2.2 + (i % 5) * 0.9,
      vz: Math.sin(a) * (2.6 + (i % 3) * 1.1),
      rotSpeed: 2.5 + (i % 6) * 0.8,
    };
  });

  // 加载绿色按钮与钢蛋模型（接入统一超时、错误状态与就地重试，并在各自揭示前确保就绪）
  let buttonModel = null;
  const buttonLoad = loadOriginalModel({ original: '绿色按钮.glb', label: '绿色按钮' }, (gltf) => {
    const m = gltf.scene;
    m.traverse((n) => {
      if (!n.isMesh) return;
      n.frustumCulled = false;
      n.castShadow = true;
      n.receiveShadow = true;
      if (n.material) n.material = n.material.clone();
    });
    m.scale.setScalar(BUTTON_SCALE);
    m.updateMatrixWorld(true);
    buttonModel = m;
    buttonGroup.add(m);
    buttonGroup.updateMatrixWorld(true);
  }, new GLTFLoader());

  const eggLoad = loadOriginalModel({ original: '钢蛋.glb', label: '钢蛋' }, (gltf) => {
    const m = gltf.scene;
    m.traverse((n) => {
      if (!n.isMesh) return;
      n.frustumCulled = false;
      n.castShadow = true;
      n.receiveShadow = true;
      if (n.material) {
        n.material = n.material.clone();
        n.material.transparent = true;
      }
    });
    m.scale.setScalar(EGG_SCALE);
    m.updateMatrixWorld(true);
    eggGroup.add(m);
    eggGroup.updateMatrixWorld(true);
  }, new GLTFLoader());

  const loads = [
    { label: '绿色按钮', load: buttonLoad },
    { label: '钢蛋', load: eggLoad },
  ];

  // 状态机：
  // hidden -> ready (显示绿按钮) -> pressing (按下按钮动画) -> falling (钢蛋坠落)
  // -> waiting_approach (钢蛋落地静置，等待玩家走近) -> shaking (靠近后蓄力震动) -> dissolving (解体化门) -> door
  let phase = enabled ? 'ready' : 'hidden';
  let timer = 0;
  let fallVel = 0;
  let pressFromYaw = 0;
  let pressTargetYaw = 0;
  const dummy = new T.Object3D();

  function enableEgg() {
    if (phase === 'hidden') {
      phase = 'ready';
      buttonGroup.visible = true;
    }
  }

  function pressButton() {
    if (phase !== 'ready' || !buttonLoad.ready || !eggLoad.ready) return;
    phase = 'pressing';
    timer = 0;
    fallVel = 0;
    if (player?.actor) {
      pressFromYaw = player.actor.rotation.y;
      pressTargetYaw = Math.atan2(
        player.position.x - BUTTON_POS.x,
        player.position.z - BUTTON_POS.z
      );
    }
  }

  const interactions = [
    {
      label: '按下绿色按钮',
      anchor: buttonGroup.position,
      focus: buttonGroup.position.clone().add(new T.Vector3(0, 0.25, 0)),
      blockers: [],
      available: () => phase === 'ready' && buttonGroup.visible && buttonLoad.ready && eggLoad.ready,
      activate: pressButton,
    },
    {
      label: '开门',
      anchor: door.focusPoint,
      focus: door.focusPoint,
      blockers: [],
      available: () => phase === 'door' && doorHolder.visible && !door.opened,
      activate: () => door.open(),
    },
  ];

  function update(delta) {
    const dt = Math.min(delta, 0.05);

    if (phase === 'pressing') {
      timer += dt;
      // 0.0–0.28s 狐狸转身俯身按下去；0.28–0.65s 按钮压到底发绿光微弹起，随后钢蛋从天而降
      const tTurn = T.MathUtils.clamp(timer / 0.25, 0, 1);
      const tPress = T.MathUtils.clamp((timer - 0.14) / 0.22, 0, 1);
      const tRebound = T.MathUtils.clamp((timer - 0.36) / 0.24, 0, 1);

      if (player?.actor) {
        const dyaw = Math.atan2(Math.sin(pressTargetYaw - pressFromYaw), Math.cos(pressTargetYaw - pressFromYaw));
        player.actor.rotation.y = pressFromYaw + dyaw * (tTurn * tTurn * (3 - 2 * tTurn));
        const bow = Math.sin(T.MathUtils.clamp(timer / 0.58, 0, 1) * Math.PI);
        player.actor.rotation.x = bow * 0.28;
      }

      if (buttonModel) {
        const down = tPress * tPress * (3 - 2 * tPress);
        const up = tRebound * tRebound * (3 - 2 * tRebound);
        const scaleY = T.MathUtils.lerp(1.0, 0.32, down) + up * 0.18;
        buttonModel.scale.set(BUTTON_SCALE, BUTTON_SCALE * scaleY, BUTTON_SCALE);
        buttonModel.position.y = -0.05 * down + 0.02 * up;
        buttonModel.traverse((n) => {
          if (n.isMesh && n.material && n.material.emissive) {
            n.material.emissive.set('#22ff66');
            n.material.emissiveIntensity = (down * (1 - up * 0.6)) * 1.4;
          }
        });
      }
      btnPulse.intensity = Math.sin(T.MathUtils.clamp((timer - 0.12) / 0.50, 0, 1) * Math.PI) * 3.5;

      if (timer >= 0.62) {
        if (player?.actor) player.actor.rotation.x = 0;
        btnPulse.intensity = 0;
        phase = 'falling';
        timer = 0;
        fallVel = 0;
        eggGroup.position.set(EGG_LAND_POS.x, EGG_START_Y, EGG_LAND_POS.z);
        eggGroup.visible = true;
      }
    } else if (phase === 'falling') {
      fallVel += 34.0 * dt;
      eggGroup.position.y -= fallVel * dt;
      if (eggGroup.position.y <= landY) {
        eggGroup.position.y = landY;
        phase = 'waiting_approach';
        timer = 0;
      }
    } else if (phase === 'waiting_approach') {
      timer += dt;
      // 落地后前 0.35s 轻微砸地余震，随后静静矗立等待玩家走近
      if (timer < 0.35) {
        const damp = 1 - timer / 0.35;
        eggGroup.position.x = EGG_LAND_POS.x + Math.sin(timer * 60) * 0.07 * damp;
        eggGroup.position.z = EGG_LAND_POS.z + Math.cos(timer * 52) * 0.06 * damp;
      } else {
        eggGroup.position.set(EGG_LAND_POS.x, landY, EGG_LAND_POS.z);
      }
      const dist = Math.hypot(
        player.position.x - EGG_LAND_POS.x,
        player.position.z - EGG_LAND_POS.z
      );
      if (dist <= EGG_APPROACH_DIST) {
        phase = 'shaking';
        timer = 0;
      }
    } else if (phase === 'shaking') {
      timer += dt;
      // 靠近后剧烈震动 0.75 秒再裂解化作小岛之门
      const p = T.MathUtils.clamp(timer / 0.75, 0, 1);
      eggGroup.position.x = EGG_LAND_POS.x + Math.sin(timer * 62) * 0.09 * p;
      eggGroup.position.z = EGG_LAND_POS.z + Math.cos(timer * 54) * 0.08 * p;
      if (timer >= 0.75) {
        phase = 'dissolving';
        timer = 0;
        eggGroup.position.set(EGG_LAND_POS.x, landY, EGG_LAND_POS.z);
        shardMesh.visible = true;
        doorHolder.visible = true;
      }
    } else if (phase === 'dissolving') {
      timer += dt;
      const t = T.MathUtils.clamp(timer / 1.35, 0, 1);
      eggGroup.scale.setScalar(1 - t * 0.25);
      eggGroup.traverse((n) => {
        if (n.isMesh && n.material) n.material.opacity = 1 - t;
      });
      shardMat.opacity = 1 - t;
      for (let i = 0; i < SHARD_COUNT; i++) {
        const s = shards[i];
        dummy.position.set(
          s.x0 + s.vx * timer,
          Math.max(landY + 0.08, s.y0 + s.vy * timer - 4.8 * timer * timer),
          s.z0 + s.vz * timer
        );
        dummy.rotation.set(timer * s.rotSpeed, timer * s.rotSpeed * 0.7, 0);
        dummy.scale.setScalar((1 - t * 0.7) * (0.7 + (i % 3) * 0.35));
        dummy.updateMatrix();
        shardMesh.setMatrixAt(i, dummy.matrix);
      }
      shardMesh.instanceMatrix.needsUpdate = true;

      if (t >= 1) {
        eggGroup.visible = false;
        shardMesh.visible = false;
        phase = 'door';
      }
    } else if (phase === 'door') {
      door.update(dt);
      door.setHandleHint(!door.opened && door.within(player.position));
      if (door.crossed(player.position, player.previous)) {
        goTo?.('island');
      }
    }
  }

  function constrain(position, previous) {
    if ((phase === 'waiting_approach' || phase === 'shaking') && eggGroup.visible) {
      const dx = position.x - EGG_LAND_POS.x;
      const dz = position.z - EGG_LAND_POS.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.65 && d > 1e-4) {
        position.x = EGG_LAND_POS.x + (dx / d) * 1.65;
        position.z = EGG_LAND_POS.z + (dz / d) * 1.65;
      }
    }
    if (phase === 'door' && doorHolder.visible) {
      door.constrain(position, previous);
    }
  }

  return {
    interactions,
    loads,
    update,
    constrain,
    enableEgg,
    pressButton,
    getPhase: () => phase,
    isPressing: () => phase === 'pressing',
    dispose() {
      buttonLoad.cancel?.();
      eggLoad.cancel?.();
    },
  };
}
