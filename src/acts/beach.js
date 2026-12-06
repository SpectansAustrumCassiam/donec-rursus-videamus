import * as T from 'three';
import { groundShadow } from '../art/contact.js';
import { disposeScene } from '../act-manager.js';
import { createWatcher, createStandingJiangAn } from '../art/beach-watcher.js';
import { createRenderGate, originalModels, preloadModel } from '../art/source-gltf.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { steerFox } from '../art/fox-steering.js';
import { createBeachMovement } from '../art/beach-movement.js';
import { buildCrimsonCoast } from '../art/coasts.js';

const SIT_DURATION = .72;
const SEATED_HOLD = 1;
const FADE_DURATION = 2.5;
const TITLE_IN = 1.4;
const TITLE_HOLD = 2;
const TITLE_OUT = 2;
const TITLE_DURATION = TITLE_IN + TITLE_HOLD + TITLE_OUT;
const POST_BLACK_HOLD = 1;
const NPC_NAME_RANGE = 3.2;
const NPC_NAME_FADE_IN = 0.45;
const NPC_NAME_HOLD = 1.6;
const NPC_NAME_FADE_OUT = 1.35;
const NPC_NAME_TOTAL = NPC_NAME_FADE_IN + NPC_NAME_HOLD + NPC_NAME_FADE_OUT;
const AN_FADE_DURATION = 2.0;

// 从《空水》吃红麻辣烫进入红海滩后，与站立江岸的四句对话
const JIANGAN_LINES = [
  '你来了。',
  '我说过，我们会再见的。',
  '继续走下去吧。',
  '我们，还会再见的。',
];

export function createBeach({ player, hud, renderer, goTo, fromKongshui = false, gameState }) {
  const scene = new T.Scene();

  // 正常流程：程野盘腿坐在左侧偏海边、月亮沉在地平线；
  // 从空水吃红麻辣烫跳进来：站着的江岸放到沙滩正中间，月亮高高升起（其余不变）
  const isFromKongshui = fromKongshui || new URLSearchParams(location.search).get('from') === 'kongshui';
  const coast = buildCrimsonCoast(scene, { highMoon: isFromKongshui });
  const seatX = isFromKongshui ? 0.6 : -2.55;
  const seatZ = isFromKongshui ? -1.6 : -3.40;
  const watcherYaw = isFromKongshui ? -0.22 : -0.32;
  const sandY = coast.ground(seatX, seatZ);

  const beachDebug = { isFromKongshui, npcName: isFromKongshui ? '江岸' : '程野', npcLoaded: false, npcError: null };
  const npc = isFromKongshui
    ? createStandingJiangAn({
        onLoaded: () => { beachDebug.npcLoaded = true; },
        onError: (err) => { beachDebug.npcError = String(err); },
      })
    : createWatcher({
        onLoaded: () => {
          beachDebug.npcLoaded = true;
          beachDebug.npcError = null;
        },
        onError: (err) => { beachDebug.npcError = String(err); },
      });
  npc.root.name = beachDebug.npcName;
  window.__beach = beachDebug;
  npc.root.position.set(seatX, sandY, seatZ);
  npc.root.rotation.y = watcherYaw;

  const movement = createBeachMovement(coast, npc.root.position, watcherYaw);
  const fox = createFoxModel(movement.ground);
  scene.add(fox.root, npc.root);
  groundShadow(scene, npc.root, coast.ground, 0.57, 0.44)();

  const leavePawPrint = contact => {
    if (contact.y - coast.ground(contact.x, contact.z) < .024) {
      coast.terrain.userData.addPawPrint?.(contact);
    }
  };
  const previous = new T.Vector3();
  let stage = 'explore', elapsed = 0, seat = 0;
  let route = [], waypoint = 0;
  let dialogueIndex = -1;
  let npcNameTriggered = false;
  let npcNameTimer = 0;

  function advanceStage(next, timeSpent = elapsed) {
    stage = next;
    elapsed -= timeSpent;
  }

  function beginSit() {
    const path = movement.route(player.position, fox.root.rotation.y);
    if (!path?.length) return;
    route = path;
    waypoint = 0;
    advanceStage('approach');
    player.enabled = false;
    player.clearInput();
  }

  function beginJiangAnDialogue() {
    stage = 'dialogue';
    elapsed = 0;
    dialogueIndex = 0;
    // 对话期间不锁移动，玩家可以一边自由走动一边按 E 推进对话
    hud.setInteraction(null);
    hud.setNpcName(null);
    hud.setDialogue({ speaker: '江岸', text: JIANGAN_LINES[0] });
  }

  function advanceJiangAnDialogue() {
    if (stage !== 'dialogue') return false;
    dialogueIndex += 1;
    if (dialogueIndex < JIANGAN_LINES.length) {
      hud.setDialogue({ speaker: '江岸', text: JIANGAN_LINES[dialogueIndex] });
      return true;
    }
    // 四句说完：收起台词，淡黑 2 秒后进入终幕沙滩场景《岸》
    hud.setDialogue(null);
    stage = 'fade-to-an';
    elapsed = 0;
    return true;
  }

  function turnFox(yaw, delta) {
    fox.root.rotation.y = steerFox(fox.root.rotation.y, yaw, delta);
    const turn = yaw - fox.root.rotation.y;
    const error = Math.atan2(Math.sin(turn), Math.cos(turn));
    return Math.abs(error);
  }

  function followRoute(delta) {
    const target = route[waypoint];
    const position = player.position;
    const dx = target.x - position.x, dz = target.z - position.z;
    const distance = Math.hypot(dx, dz);
    const finalStep = waypoint === route.length - 1;
    const pace = finalStep ? Math.min(FOX_WALK_SPEED, .28 + 2.2 * distance) : FOX_WALK_SPEED;
    const step = Math.min(distance, pace * delta);
    previous.copy(position);
    if (step > 0) {
      const yaw = target.heading ?? (finalStep ? movement.seatHeading : Math.atan2(-dx, -dz));
      turnFox(yaw, delta);
      position.x += dx * step / distance;
      position.z += dz * step / distance;
      movement.constrain(position, previous, fox.root.rotation.y, finalStep || target.heading != null);
    }
    position.y = movement.ground(position.x, position.z);
    const traveled = Math.hypot(position.x - previous.x, position.z - previous.z);
    player.speed = traveled / Math.max(.001, delta);
    player.stride += traveled;
    fox.root.position.copy(position);
    player.updateCamera(delta);
    if (Math.hypot(target.x - position.x, target.z - position.z) > .006) return;
    waypoint++;
    if (waypoint === route.length) {
      player.speed = 0;
      advanceStage('sit');
    } else if (waypoint === route.length - 1) {
      advanceStage('align');
    }
  }

  // 从空水来：靠近站立江岸按 E 对话（4 句逐句按 E 推进，说完淡黑进《岸》）；正常进法：靠近程野按 E 坐下
  const interactions = isFromKongshui ? [{
    label: '对话',
    anchor: npc.root.position,
    focus: npc.root.position.clone().add(new T.Vector3(0, 1.35, 0)),
    blockers: [coast.terrain, ...coast.obstacles],
    available: () => stage === 'explore' && fox.root.children.length > 0 && npc.root.children.length > 0,
    activate: beginJiangAnDialogue,
  }] : [{
    label: '坐下', anchor: npc.root.position,
    focus: npc.root.position.clone().add(new T.Vector3(0, .65, 0)),
    blockers: [coast.terrain, ...coast.obstacles],
    available: () => stage === 'explore' && fox.root.children.length > 0 && npc.root.children.length > 0,
    activate: beginSit,
  }];

  const prepareRender = createRenderGate({
    hud,
    scene,
    renderer,
    camera: player.camera,
    models: [
      { label: '狐狸', load: fox.load },
      { label: isFromKongshui ? '江岸' : '程野', load: npc.load },
    ],
  });

  return {
    scene,
    look: coast.look,
    interactions,
    prepareRender,
    enter() {
      if (isFromKongshui) {
        preloadModel(originalModels.potatoTree);
        preloadModel(originalModels.chengye);
      }
      const x = 0, z = 3.2, yaw = -.075;
      const pitch = T.MathUtils.degToRad(15);
      const behind = 6, clearance = 2.5;
      const { camera } = player;
      const { ground } = movement;
      const cameraGround = ground(x + behind * Math.sin(yaw), z + behind * Math.cos(yaw));
      const height = cameraGround + clearance - ground(x, z) - behind * Math.tan(pitch);
      const narrow = T.MathUtils.clamp(1.08 - camera.aspect, 0, .7);
      const distance = behind / (Math.cos(pitch) * (1 + narrow * .47));
      player.place({ actor: fox.root, ground, obstacles: coast.obstacles, manualMovement: movement, x, z, heading: -.08,
        yaw, pitch, height, distance, side: 0, lead: 0,
        walkSpeed: FOX_WALK_SPEED, sprintMultiplier: 1 });
      // Fit the two sides of the scene on narrow screens, then place the horizon optically.
      const framing = Math.max(1, .54 / camera.aspect);
      const width = camera.aspect * framing;
      const horizon = .5 - .5 * Math.tan(pitch) / (framing * Math.tan(T.MathUtils.degToRad(camera.fov / 2)));
      camera.setViewOffset(camera.aspect, 1, (camera.aspect - width) / 2,
        (1 - framing) / 2 + (horizon - 1 / 3) * framing, width, framing);
    },
    canMove: () => stage === 'explore' || (isFromKongshui && stage === 'dialogue'),
    onInteract() {
      if (isFromKongshui && stage === 'dialogue') {
        return advanceJiangAnDialogue();
      }
      return false;
    },
    constrain(position, previous) {
      movement.constrain(position, previous, fox.root.rotation.y);
    },
    update(delta, active, frameSeconds = delta) {
      coast.update(delta);
      if (isFromKongshui) {
        npc.update?.({ delta, speed: 0 });
        if (active) {
          if (stage === 'explore') {
            const npcVisible = npc.load.ready && npc.root.children.length > 0;
            const dist = Math.hypot(player.position.x - npc.root.position.x, player.position.z - npc.root.position.z);
            if (npcVisible && !npcNameTriggered && dist <= NPC_NAME_RANGE) {
              npcNameTriggered = true;
              npcNameTimer = 0;
            }
            if (npcNameTriggered && npcNameTimer < NPC_NAME_TOTAL) {
              npcNameTimer += delta;
              const fadeIn = T.MathUtils.smoothstep(npcNameTimer, 0, NPC_NAME_FADE_IN);
              const fadeOut = T.MathUtils.smoothstep(NPC_NAME_TOTAL - npcNameTimer, 0, NPC_NAME_FADE_OUT);
              hud.setNpcName('江岸', Math.min(fadeIn, fadeOut));
            } else {
              hud.setNpcName(null);
            }
          } else if (stage === 'dialogue') {
            // 对话期间玩家可自由走动，保持对话框直至按 E 读完四句
            hud.setNpcName(null);
          } else if (stage === 'fade-to-an') {
            elapsed += Math.min(Math.max(frameSeconds, delta), 0.5);
            const amount = T.MathUtils.smoothstep(elapsed, 0, AN_FADE_DURATION);
            hud.setBlackout(amount, 0);
            if (elapsed >= AN_FADE_DURATION) {
              stage = 'leaving';
              goTo('an');
            }
          }
        }
      } else if (active) {
        // Only the black-screen sequence is measured in real time, not the fox animation.
        elapsed += stage === 'fade' || stage === 'title' || stage === 'post-black' ? frameSeconds : delta;
        switch (stage) {
          case 'approach':
            followRoute(delta);
            break;
          case 'align':
            if (turnFox(movement.seatHeading, delta) < .012) advanceStage('approach');
            break;
          case 'sit':
            turnFox(movement.seatHeading, delta);
            seat = T.MathUtils.smootherstep(elapsed, 0, SIT_DURATION);
            if (elapsed >= SIT_DURATION) advanceStage('seated', SIT_DURATION);
            break;
          case 'seated':
            if (elapsed >= SEATED_HOLD) advanceStage('fade', SEATED_HOLD);
            break;
          case 'fade':
            hud.setBlackout(T.MathUtils.smoothstep(elapsed, 0, FADE_DURATION), 0);
            if (elapsed >= FADE_DURATION) {
              if (!gameState?.beachTitleShown) {
                if (gameState) gameState.beachTitleShown = true;
                advanceStage('title', FADE_DURATION);
              } else {
                // 再次坐下时，黑屏停 1 秒直接进空水
                advanceStage('post-black', FADE_DURATION);
              }
            }
            break;
          case 'title': {
            const fadeIn = T.MathUtils.smoothstep(elapsed, 0, TITLE_IN);
            const fadeOut = T.MathUtils.smoothstep(TITLE_DURATION - elapsed, 0, TITLE_OUT);
            hud.setStoryTitle(Math.min(fadeIn, fadeOut));
            if (elapsed >= TITLE_DURATION) {
              hud.setStoryTitle(0);
              advanceStage('post-black', TITLE_DURATION);
            }
            break;
          }
          case 'post-black':
            if (elapsed >= POST_BLACK_HOLD) {
              advanceStage('leaving', POST_BLACK_HOLD);
              goTo('kongshui');
            }
            break;
        }
      }
      fox.update({ delta: stage === 'explore' ? Math.min(delta, .05) : delta,
        speed: player.speed, seat, onPawContact: leavePawPrint });
    },
    dispose() {
      fox.load.cancel?.();
      npc.cancel?.();
      hud.setSceneLoading(null);
      hud.setNpcName(null);
      hud.setDialogue(null);
      disposeScene(scene);
    },
  };
}
