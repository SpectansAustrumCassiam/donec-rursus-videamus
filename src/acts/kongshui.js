// 新场景：《空水》（狐狸的梦）— v11 + 风起云涌补充
// - 无瀑布、全场景完全静音；前方 35m 悬浮半径 40m、球心高 80m 的低对比深灰褐细石球
// - 龙椅正面 3 级红漆金边台阶：上下台阶身体保持水平（俯仰 ≤5°）、换级 ~0.25s 平滑过渡、台阶限速 0.5m/s、沿正中隐形挡墙绝不掉边穿模
// - 风起云涌贴水薄雾流从龙椅脚下一波波向外涌出（0.2–1m 高，1–2m/s 外流至 30–40m 淡没），龙椅与三杯清清楚楚
// - 按 E 固定流程：正面 2m 内分颜色提示（"E 红色麻辣烫/蓝色麻辣烫/紫色麻辣烫"）→ 锁控 → 沿台阶正中慢走上座面到该杯前 →
//   2.5s 吃动作（肩部下沉、双前腿肘部随低头自然弯曲、前爪稳踩座面不滑动）→ 杯消失并跨幕记住 →
//   吃完后 2s 淡黑：蓝杯进雪景，红杯进江岸所在的红沙滩，紫杯进园林
// - 10 条真实银鱼围着狐狸 5–15m 半径慢速绕游（高 1.5–4m，避开狐狸与龙椅）+ 2–5cm 小透明球泡泡；远处 150–250m 若隐若现跃水大鲸鱼
// - 狐狸耳朵调轻（3–5° 慢速轻晃，无弹簧回弹）；第一幕真水体 + 4x MSAA 倒影 + caustic-volume 多脚掌真涟漪

import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { steerFox } from '../art/fox-steering.js';
import { createKongshuiSky, SPHERE_CENTER } from '../art/kongshui-sky.js';
import { createKongshuiMist, THRONE_CENTER } from '../art/kongshui-mist.js';
import { createRenderGate, prepareModels } from '../art/source-gltf.js';
import { createKongshuiWater, WATER_Y } from '../art/kongshui-water.js';
import { createKongshuiFish } from '../art/kongshui-fish.js';
import { createKongshuiThrone } from '../art/kongshui-throne.js';
import { createKongshuiWhale } from '../art/kongshui-whale.js';

const INTRO_FADE_SECONDS = 4.0;
const GAZE_TRIGGER_SECONDS = 5.0;
const GAZE_RECOVER_SECONDS = 3.0;
const GAZE_BOOST_MAX = 0.15;

// 上下台阶参数（v11）：身体俯仰最多 5°，换级约 0.25s 平滑过渡，台阶上慢走 0.5m/s
const STAIR_WALK_SPEED = 0.50;
const MAX_BODY_PITCH_RAD = T.MathUtils.degToRad(5);
const EAT_BOW_END  = 0.55;
const EAT_CHEW_END = 1.95;
const EAT_TOTAL    = 2.50;
const FADE_OUT_SECONDS = 2.0;
const THRONE_STATUS_RANGE = 10.5;

export function createKongshui({ player, hud, renderer, noise, reducedMotion, goTo, cupJourney, handheld = false }) {
  const scene = new T.Scene();
  scene.name = '空水（狐狸的梦）';

  const hemiLight = new T.HemisphereLight('#E0CED8', '#4F5A6E', 0.96);
  scene.add(hemiLight);

  const twilightKeyLight = new T.DirectionalLight('#FFEAD4', 1.38);
  twilightKeyLight.position.set(45, 55, 40);
  twilightKeyLight.castShadow = true;
  twilightKeyLight.shadow.mapSize.set(1024, 1024);
  twilightKeyLight.shadow.camera.near = 1;
  twilightKeyLight.shadow.camera.far = 160;
  twilightKeyLight.shadow.camera.left = -22;
  twilightKeyLight.shadow.camera.right = 22;
  twilightKeyLight.shadow.camera.top = 22;
  twilightKeyLight.shadow.camera.bottom = -22;
  twilightKeyLight.shadow.bias = -0.0005;
  scene.add(twilightKeyLight);

  const waterBounceLight = new T.DirectionalLight('#D6C0CA', 0.34);
  waterBounceLight.position.set(0, -10, -25);
  scene.add(waterBounceLight);

  // 固定流程状态：idle -> walk (沿台阶正中走到目标杯前) -> eat (2.5s 弯腿低头吃) -> fade (2s 渐黑跳转)
  let eatSeq = {
    phase: 'idle',
    elapsed: 0,
    cupEntry: null,
    waypoints: [],
    wpIndex: 0,
    targetHeading: 0,
    camYawTarget: -0.58,
    autoSpeed: 0,
    jumped: false,
  };

  const sky = createKongshuiSky(scene);
  const mist = createKongshuiMist(scene);
  const water = createKongshuiWater(scene, { renderer, noise, handheld });
  const fish = createKongshuiFish(scene);
  const whale = createKongshuiWhale(scene);
  const throne = createKongshuiThrone(scene, {
    player,
    eatenCups: cupJourney.eatenCups,
    isBusy: () => eatSeq.phase !== 'idle',
    onStartEat(cupEntry) {
      startEatSequence(cupEntry);
    },
  });

  // 统一可行走高度：水面 (0) + 红漆金边台阶 (平滑过渡) + 龙椅座面 (seatY)
  const kongshuiGround = (x, z) => Math.max(WATER_Y, throne.groundHeight(x, z));

  // 传入 maxBodyPitch: 5° 让狐狸上下台阶时身子全程保持水平，绝不栽头
  const fox = createFoxModel(kongshuiGround, { maxBodyPitch: MAX_BODY_PITCH_RAD });
  scene.add(fox.root);

  function startEatSequence(cupEntry) {
    if (!throne.isReady() || !cupEntry?.loaded || cupJourney.eatenCups.has(cupEntry.spec.id) || eatSeq.phase !== 'idle') return;
    const lx = player.position.x - THRONE_CENTER.x;
    const lz = player.position.z - THRONE_CENTER.z;
    const stairFrontZ = throne.getStairFrontZ();
    const topLandingZ = throne.getTopLandingZ();

    const waypoints = [];
    // 自动上台阶严格沿台阶正中（x = THRONE_CENTER.x）上下，绝不碰边或穿模
    if (lz > 1.56 || Math.abs(lx) > 0.22) {
      waypoints.push(new T.Vector3(THRONE_CENTER.x, WATER_Y, stairFrontZ + 0.18));
    }
    if (lz > 0.80) {
      waypoints.push(new T.Vector3(THRONE_CENTER.x, throne.getSeatY(), topLandingZ));
    }
    waypoints.push(cupEntry.standPos.clone());

    const dx = cupEntry.anchor.x - cupEntry.standPos.x;
    const dz = cupEntry.anchor.z - cupEntry.standPos.z;
    const targetHeading = Math.atan2(-dx, -dz);
    const camYawTarget = cupEntry.spec.offsetX > 0 ? 0.58 : -0.58;

    eatSeq = {
      phase: 'walk',
      elapsed: 0,
      cupEntry,
      waypoints,
      wpIndex: 0,
      targetHeading,
      camYawTarget,
      autoSpeed: 0,
      jumped: false,
    };
    player.enabled = false;
    player.clearInput();
    hud.setInteraction(null);
  }

  const look = {
    sun: new T.Vector3(0.45, 0.24, -0.86).normalize(),
    rays: 0,
    fogDensity: 0,
    fogFalloff: 0.1,
    layerAmt: [0, 0, 0],
    sat: 1.0,
    exposure: 1.04,
    vignette: 0.22,
    grain: 0.0,
    filmic: false,
    lift: '#040406',
    gain: '#fffbf7',
  };

  let elapsed = 0;
  let introElapsed = 0;
  let idleSeconds = 0;
  let gazeSeconds = 0;
  let gazeBoost = 0;

  const camForward = new T.Vector3();
  const toSphere = new T.Vector3();
  const lookTarget = new T.Vector3();
  const euler = new T.Euler(0, 0, 0, 'YXZ');

  // 吃东西姿态复用对象（肩部下沉 + 双前腿 IK 自然弯曲 + 前爪贴座面不滑动）
  const eatHeadTarget = new T.Vector3();
  const eatDir = new T.Vector3();
  const eatPoseObj = {
    weight: 0,
    dropF: 0.68,
    dropH: 0.14,
    fwd: 0.045,
    headTarget: eatHeadTarget,
    headPitch: 0.95,
    jaw: 0,
  };

  function computeEatPose(t, cupEntry) {
    let bow = 0;
    let chewDown = 0;

    if (t < EAT_BOW_END) {
      bow = T.MathUtils.smootherstep(t, 0, EAT_BOW_END);
    } else if (t < EAT_CHEW_END) {
      bow = 1.0;
      const u = (t - EAT_BOW_END) / (EAT_CHEW_END - EAT_BOW_END);
      chewDown = 0.5 - 0.5 * Math.cos(u * Math.PI * 6.0);
    } else {
      bow = 1.0 - T.MathUtils.smootherstep(t, EAT_CHEW_END, EAT_TOTAL);
    }

    eatDir.set(
      cupEntry.anchor.x - player.position.x,
      0,
      cupEntry.anchor.z - player.position.z
    );
    const dist = eatDir.length();
    if (dist > 1e-4) eatDir.multiplyScalar(1 / dist);
    else eatDir.set(0, 0, -1);

    const seatY = throne.getSeatY();
    eatHeadTarget.set(
      cupEntry.anchor.x - eatDir.x * 0.14,
      seatY + 0.24 - 0.045 * chewDown,
      cupEntry.anchor.z - eatDir.z * 0.14
    );

    eatPoseObj.weight = bow;
    eatPoseObj.dropF = 0.64 + 0.09 * chewDown;
    eatPoseObj.dropH = 0.14;
    eatPoseObj.fwd = 0.04;
    eatPoseObj.headPitch = 0.90 + 0.20 * chewDown;
    eatPoseObj.jaw = 0.06 + 0.18 * chewDown;
    return eatPoseObj;
  }

  function applyExtendedLookUp() {
    const pitch = player.shot.pitch;
    if (pitch >= 0.04) return;

    const upProgress = T.MathUtils.clamp((0.04 - pitch) / 0.40, 0, 1);
    const smoothUp = T.MathUtils.smootherstep(upProgress, 0, 1);
    const targetElev = T.MathUtils.lerp(0.0, T.MathUtils.degToRad(84), smoothUp);

    const camera = player.camera;
    const yaw = player.shot.yaw;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);

    const backDist = T.MathUtils.lerp(player.shot.distance, 2.3, smoothUp);
    const camX = player.position.x + sin * backDist;
    const camZ = player.position.z + cos * backDist;
    const camY = T.MathUtils.lerp(camera.position.y, 0.48, smoothUp);
    camera.position.set(camX, Math.max(0.32, camY), camZ);

    euler.set(targetElev, yaw, player.roll, 'YXZ');
    camForward.set(0, 0, -1).applyEuler(euler);
    lookTarget.copy(camera.position).addScaledVector(camForward, 25);
    camera.up.set(0, 1, 0);
    camera.lookAt(lookTarget);
    camera.updateMatrixWorld();
  }

  // 只有在踩到水面（y ≈ 0）时才触发 caustic-volume 真高度场涟漪；走上干台阶/座面不冒水波
  function handlePawContact(contact) {
    if (contact.y <= WATER_Y + 0.03) {
      water.addRipple(contact.x, contact.z, 2, 0.05);
    }
  }

  const debugApi = {
    get state() {
      return {
        elapsed,
        idleSeconds,
        gazeSeconds,
        gazeBoost,
        eatPhase: eatSeq.phase,
        eating: eatSeq.phase !== 'idle',
        eatenCups: throne.getEaten(),
        seatY: throne.getSeatY(),
        fishCount: fish.count(),
        rippleSimReady: water.simReady,
        position: player.position.toArray(),
        pitch: player.shot.pitch,
        yaw: player.shot.yaw,
      };
    },
    setIdleSeconds(s) { idleSeconds = s; },
    setElapsed(s) { elapsed = introElapsed = s; },
    goNearThrone() {
      const z = throne.getStairFrontZ() + 1.10;
      player.position.set(THRONE_CENTER.x, kongshuiGround(THRONE_CENTER.x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = 0;
      player.shot.yaw = 0;
      player.shot.pitch = 0.14;
      player.updateCamera(0);
    },
    goOnThrone() {
      const z = throne.getTopLandingZ();
      player.position.set(THRONE_CENTER.x, kongshuiGround(THRONE_CENTER.x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = 0;
      player.shot.yaw = -0.52;
      player.shot.pitch = 0.22;
      player.updateCamera(0);
    },
    eatCup(id = 'blue') {
      const entry = throne.getCupEntry(id);
      if (entry) startEatSequence(entry);
    },
    triggerWhale: () => whale.triggerBreach(player.position),
    triggerCompanionDot: () => mist.triggerCompanionDot(player.position, fox.root.rotation.y),
    addRipple: (x, z, h = 2, r = 0.05) => water.addRipple(x, z, h, r),
  };

  let showingThroneLoading = false;
  // 空水入场前必须等狐狸、银鱼、龙椅与全部剩余杯子加载并绘制就绪后再淡入/解锁
  const prepareRender = createRenderGate({
    hud,
    scene,
    renderer,
    camera: player.camera,
    models: [
      { label: '狐狸', load: fox.load },
      { label: '银鱼', load: fish.load },
      ...throne.loads,
    ],
    extraGpuTasks: [{
      label: '龙椅',
      prepare: () => throne.prepareGpu(renderer),
      getError: () => throne.getGpuError(),
      retry: () => throne.retryGpu(),
    }],
  });

  return {
    scene,
    look,
    interactions: throne.interactions,
    prepareRender,
    enter() {
      elapsed = introElapsed = 0;
      idleSeconds = 0;
      gazeSeconds = 0;
      gazeBoost = 0;
      eatSeq = {
        phase: 'idle',
        elapsed: 0,
        cupEntry: null,
        waypoints: [],
        wpIndex: 0,
        targetHeading: 0,
        camYawTarget: -0.58,
        autoSpeed: 0,
        jumped: false,
      };

      showingThroneLoading = false;
      hud.setBlackout(1, 0);

      // groundFollow: 0.16 对应约 0.25s 平滑换级高度过渡（不瞬掉、不悬空）
      player.place({
        actor: fox.root,
        ground: kongshuiGround,
        groundFollow: 0.16,
        x: 0,
        z: 0,
        heading: 0,
        yaw: 0,
        pitch: 0.10,
        height: 0.72,
        distance: 3.3,
        side: 0,
        lead: 0.45,
        walkSpeed: FOX_WALK_SPEED,
        sprintMultiplier: 1.5,
        curvedSteering: true,
      });

      window.__kongshui = debugApi;
    },
    canMove: () => eatSeq.phase === 'idle',
    constrain(position, previous) {
      throne.constrain(position, previous);
    },
    update(delta, active, frameSeconds = delta) {
      const step = Math.min(delta, 0.05);
      // 剧情等待/吃杯/淡黑使用有界真实帧间隔（上限 0.5s），避免低帧下被 delta<=0.06 拖成假死；
      // 狐狸骨骼动画仍使用 step<=0.05 保持稳定。
      const realStep = Math.min(Math.max(frameSeconds, delta), 0.5);
      const walkStep = Math.min(Math.max(frameSeconds, delta), 0.25);
      elapsed += delta;
      introElapsed += realStep;

      // 激活后若发生上下文恢复等情况，继续维护王座 GPU 状态并在靠近时提供原地重试
      if (active && eatSeq.phase === 'idle') {
        const throneGpuReady = throne.prepareGpu(renderer);
        const distToThrone = Math.hypot(player.position.x - THRONE_CENTER.x, player.position.z - THRONE_CENTER.z);
        if (!throneGpuReady && distToThrone <= THRONE_STATUS_RANGE) {
          const modelsReady = prepareModels(hud, throne.loads);
          if (modelsReady) {
            if (throne.getGpuError?.()) {
              console.warn('[kongshui] throne GPU prepare failed', throne.getGpuError());
              hud.setSceneLoading('加载失败，请重试。', throne.retryGpu);
            } else {
              hud.setSceneLoading('加载中…', null);
            }
          }
          showingThroneLoading = true;
        } else if (showingThroneLoading) {
          hud.setSceneLoading(null);
          showingThroneLoading = false;
        }
      } else if (showingThroneLoading) {
        hud.setSceneLoading(null);
        showingThroneLoading = false;
      }

      // 在台阶上慢速走（约 0.5m/s），回到水面上恢复正常步速
      if (eatSeq.phase === 'idle') {
        const onStairs = throne.isOnStairs(player.position);
        player.walkSpeed = onStairs ? STAIR_WALK_SPEED : FOX_WALK_SPEED;
        player.sprintMultiplier = onStairs ? 1.0 : 1.5;
      }

      // 1. 开场 4 秒慢慢亮起；吃完后进入 2 秒淡黑跳转
      if (eatSeq.phase === 'fade') {
        eatSeq.elapsed += realStep;
        const fadeOut = T.MathUtils.clamp(eatSeq.elapsed / FADE_OUT_SECONDS, 0, 1);
        hud.setBlackout(fadeOut, 0);
        if (fadeOut >= 1 && !eatSeq.jumped) {
          eatSeq.jumped = true;
          goTo(eatSeq.destination);
        }
      } else {
        const fadeDuration = reducedMotion ? 2.0 : INTRO_FADE_SECONDS;
        if (introElapsed < fadeDuration) {
          hud.setBlackout(1 - T.MathUtils.smootherstep(introElapsed, 0, fadeDuration), 0);
        } else {
          hud.setBlackout(0, 0);
        }
      }

      const busy = eatSeq.phase !== 'idle';

      // 2. 沿台阶正中走到目标杯前，播放进食动作，然后淡出到对应场景
      let currentSpeed = player.speed;
      let currentEatPose = null;

      if (eatSeq.phase === 'walk') {
        eatSeq.elapsed += realStep;
        const wp = eatSeq.waypoints[eatSeq.wpIndex];
        const dx = wp.x - player.position.x;
        const dz = wp.z - player.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= 0.045) {
          player.position.x = wp.x;
          player.position.z = wp.z;
          eatSeq.wpIndex++;
          if (eatSeq.wpIndex >= eatSeq.waypoints.length) {
            eatSeq.phase = 'eat';
            eatSeq.elapsed = 0;
            eatSeq.autoSpeed = 0;
          }
        } else {
          const desiredHeading = Math.atan2(-dx, -dz);
          fox.root.rotation.y = steerFox(fox.root.rotation.y, desiredHeading, walkStep);
          const walkSpeed = throne.isOnStairs(player.position) ? STAIR_WALK_SPEED : FOX_WALK_SPEED * 0.72;
          const moveDist = Math.min(dist, walkSpeed * walkStep);
          player.position.x += (dx / dist) * moveDist;
          player.position.z += (dz / dist) * moveDist;
          eatSeq.autoSpeed = moveDist / Math.max(walkStep, 1e-4);
        }

        // 台阶高度查询已平滑换级，直接跟随，避免二次缓动使脚落在踏面下。
        const targetY = kongshuiGround(player.position.x, player.position.z);
        player.position.y = targetY;
        fox.root.position.copy(player.position);

        player.shot.yaw = T.MathUtils.damp(player.shot.yaw, eatSeq.camYawTarget, 2.2, step);
        player.shot.pitch = T.MathUtils.damp(player.shot.pitch, 0.20, 2.2, step);
        player.updateCamera(step);

        currentSpeed = eatSeq.autoSpeed;
      } else if (eatSeq.phase === 'eat') {
        eatSeq.elapsed += realStep;
        fox.root.rotation.y = steerFox(fox.root.rotation.y, eatSeq.targetHeading, step);
        const targetY = kongshuiGround(player.position.x, player.position.z);
        player.position.y = targetY;
        fox.root.position.copy(player.position);

        player.shot.yaw = T.MathUtils.damp(player.shot.yaw, eatSeq.camYawTarget, 2.2, step);
        player.shot.pitch = T.MathUtils.damp(player.shot.pitch, 0.22, 2.2, step);
        player.updateCamera(step);

        currentSpeed = 0;
        currentEatPose = computeEatPose(eatSeq.elapsed, eatSeq.cupEntry);

        if (eatSeq.elapsed >= EAT_TOTAL) {
          eatSeq.destination = cupJourney.select(eatSeq.cupEntry.spec.id);
          if (eatSeq.destination) throne.finishEatCup(eatSeq.cupEntry.spec.id);
          currentEatPose = null;
          eatSeq.phase = eatSeq.destination ? 'fade' : 'idle';
          eatSeq.elapsed = 0;
        }
      } else if (eatSeq.phase === 'fade') {
        currentSpeed = 0;
      }

      if (!busy) applyExtendedLookUp();

      if (player.speed < 0.04 && !busy) idleSeconds += delta;
      else idleSeconds = 0;

      // 盯着球看 5 秒 -> 球亮 +15%；移开 3 秒恢复
      player.camera.getWorldDirection(camForward);
      toSphere.copy(SPHERE_CENTER).sub(player.camera.position).normalize();
      const lookingAtSphere = camForward.dot(toSphere) > 0.88;
      if (lookingAtSphere) {
        gazeSeconds += delta;
        if (gazeSeconds >= GAZE_TRIGGER_SECONDS) {
          gazeBoost = T.MathUtils.damp(gazeBoost, GAZE_BOOST_MAX, 2.2, delta);
        }
      } else {
        gazeSeconds = 0;
        gazeBoost = Math.max(0, gazeBoost - (GAZE_BOOST_MAX / GAZE_RECOVER_SECONDS) * delta);
      }

      const { cycle } = sky.update(delta, player.position, gazeBoost);
      mist.update(delta, player.position, currentSpeed, idleSeconds, fox.root.rotation.y);
      fish.update(delta, player.position);
      whale.update(delta, player.position, cycle);
      water.update(delta, player.position, { cycle });

      twilightKeyLight.position.set(player.position.x + 45, 55, player.position.z + 40);
      twilightKeyLight.target.position.set(player.position.x, WATER_Y, player.position.z);
      twilightKeyLight.target.updateMatrixWorld();

      fox.update({
        delta: step,
        speed: currentSpeed,
        eatPose: currentEatPose,
        onPawContact: currentSpeed > 0.06 ? handlePawContact : undefined,
      });
    },
    dispose() {
      if (window.__kongshui === debugApi) delete window.__kongshui;
      fox.load.cancel?.();
      fish.cancel?.();
      throne.dispose();
      hud.setSceneLoading(null);
      hud.setBlackout(0, 0);
      water.dispose();
      disposeScene(scene);
    },
  };
}
