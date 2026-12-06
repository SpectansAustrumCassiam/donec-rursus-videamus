// 终幕沙滩场景：《岸》
// - 写实暖桃暮色海天（带雪景同款柔和太阳）+ 双层微法线/交替蕾丝白沫海浪 + 512×512 烘焙湿润灰褐沙滩与狐狸脚印
// - 左侧破旧海边涂鸦老屋（原版 破损老屋.glb 镂空门洞 + 自由张扬不协调街头涂鸦 + 真沙滩地面）+ 门口旁结满精细土豆的土豆树（靠近显示“土豆树”）
// - 房子背面靠海侧：可进入的原版破旧老屋，内放工具箱，打开喷涌大量精细防穿模土豆 -> 老屋下沉入土 -> 龙椅王座配原版风起云涌气流升出地面（摆放剩余未吃麻辣烫）
// - 远处海边：盘腿面海而坐的程野，靠近显示“程野”并可逐句对话（你在祈祷什么。/ 你在恐惧什么。/ 你在忧伤什么。），说完即止无跳转
// - 红杯最后完成时，屋内工具箱的原有流程结束后，龙椅位置打开暴雨岛的门。

import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createRenderGate } from '../art/source-gltf.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { createAnSeaSky, anShoreX } from '../art/an-sea-sky.js';
import { createAnTerrain, HOUSE_CENTER, POTATO_TREE_POS } from '../art/an-terrain.js';
import { createAnEasterEgg } from '../art/an-easter-egg.js';
import { createAnRuinThrone, RUIN_CENTER } from '../art/an-ruin-throne.js';
import { createWatcher } from '../art/beach-watcher.js';
import { createBranchPortal, returnToKongshui } from '../art/cup-branch-end.js';

const CHENGYE_Z = -23.5;
const CHENGYE_POS = { x: anShoreX(CHENGYE_Z) - 3.15, z: CHENGYE_Z };
const CHENGYE_LINES = [
  '你在祈祷什么。',
  '你在恐惧什么。',
  '你在忧伤什么。',
];

export function createAn(context) {
  const { player, hud, renderer, noise, goTo, forceEgg = false, cupJourney } = context;
  const scene = new T.Scene();
  scene.name = '岸';

  const clock = { value: 0 };
  const { look, sun } = createAnSeaSky(scene, { noise, clock });
  const { terrain, ground, constrain, potatoTree, loads: terrainLoads, cancel: cancelTerrain } = createAnTerrain(scene, { noise, clock, sun });

  // 房子背面靠海处：可进入破旧老屋 + 工具箱喷土豆 + 老屋下沉 + 龙椅王座（带汹涌云雾与剩余未吃麻辣烫）升起
  const redFinal = cupJourney.isFinalAt('red', 'an');
  const ruinThrone = createAnRuinThrone(scene, context, { ground, replaceThrone:redFinal });
  const combinedGround = (x, z) => ruinThrone.groundHeight(x, z);
  const { x: ruinX, z: ruinZ } = RUIN_CENTER;
  const portal = redFinal
    ? createBranchPortal(scene, context, { x:ruinX, y:ground(ruinX, ruinZ), z:ruinZ }) : null;
  const returnTarget = cupJourney.canReturnAt('red', 'an')
    ? returnToKongshui(ruinX + 1.9, ground(ruinX + 1.9, ruinZ + 1.7), ruinZ + 1.7, goTo) : null;
  if (returnTarget) returnTarget.available = () => ruinThrone.getPhase() === 'throne_ready';

  // 远处海边盘腿面海而坐的程野（远离出生点约 30m，安静坐在浪边）
  const chengYe = createWatcher();
  chengYe.root.name = '海边程野';
  const chengYeY = ground(CHENGYE_POS.x, CHENGYE_POS.z);
  chengYe.root.position.set(CHENGYE_POS.x, chengYeY - 0.02, CHENGYE_POS.z);
  // createWatcher 内部默认面朝 -Z，转 -PI/2 后正面朝向 +X 大海
  chengYe.root.rotation.y = -Math.PI * 0.52;
  scene.add(chengYe.root);

  let chengYeLine = -1; // -1 未开始，0..2 对话中
  let chengYeDone = false;

  const chengYeAnchor = new T.Vector3(CHENGYE_POS.x, chengYeY + 0.45, CHENGYE_POS.z);
  const chengYeInteraction = {
    get label() {
      if (chengYeLine < 0) return '对话';
      return chengYeLine < CHENGYE_LINES.length - 1 ? '继续' : '结束';
    },
    anchor: chengYeAnchor,
    focus: chengYeAnchor,
    blockers: [],
    available: () => chengYe.load.ready && chengYe.root.children.length > 0 && !chengYeDone && !ruinThrone.busy
      && Math.hypot(player.position.x - CHENGYE_POS.x, player.position.z - CHENGYE_POS.z) <= 4.2,
    activate() {
      if (chengYeDone) return;
      if (chengYeLine < 0) {
        chengYeLine = 0;
        hud?.setDialogue({ speaker: '程野', text: CHENGYE_LINES[0] });
      } else if (chengYeLine < CHENGYE_LINES.length - 1) {
        chengYeLine++;
        hud?.setDialogue({ speaker: '程野', text: CHENGYE_LINES[chengYeLine] });
      } else {
        chengYeLine = -1;
        chengYeDone = true;
        hud?.setDialogue(null);
      }
    },
  };

  // 旧钢蛋原型保留于独立预览。正式三杯路线使用旧屋末端的单向门。
  const params = new URLSearchParams(location.search);
  const eggPreview = forceEgg || (params.get('act') === 'an' && params.get('egg') === '1');
  const easterEgg = eggPreview
    ? createAnEasterEgg(scene, { ground: combinedGround, player, goTo, enabled: true })
    : null;

  const fox = createFoxModel(combinedGround);
  scene.add(fox.root);

  const leavePawPrint = (contact) => {
    if (contact.y - ground(contact.x, contact.z) < 0.03) {
      terrain.userData.addPawPrint?.(contact);
    }
  };

  const debugApi = {
    goBeach() {
      const x = 0.0, z = 9.5;
      player.position.set(x, combinedGround(x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = -0.06;
      player.shot.yaw = -0.08;
      player.shot.pitch = 0.11;
      player.updateCamera(0);
    },
    goHouse() {
      const x = HOUSE_CENTER.x + 4.4, z = HOUSE_CENTER.z;
      player.position.set(x, combinedGround(x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = Math.PI * 0.5;
      player.shot.yaw = Math.PI * 0.5;
      player.shot.pitch = 0.08;
      player.updateCamera(0);
    },
    goPotatoTree() {
      const x = POTATO_TREE_POS.x + 2.6, z = POTATO_TREE_POS.z + 1.4;
      player.position.set(x, combinedGround(x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = Math.PI * 0.35;
      player.shot.yaw = Math.PI * 0.35;
      player.shot.pitch = 0.10;
      player.updateCamera(0);
    },
    goRuin() {
      const x = RUIN_CENTER.x, z = RUIN_CENTER.z + 3.6;
      player.position.set(x, combinedGround(x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = 0;
      player.shot.yaw = 0;
      player.shot.pitch = 0.08;
      player.updateCamera(0);
    },
    goChengYe() {
      const x = CHENGYE_POS.x - 1.8, z = CHENGYE_POS.z + 2.2;
      player.position.set(x, combinedGround(x, z), z);
      fox.root.position.copy(player.position);
      fox.root.rotation.y = -0.55;
      player.shot.yaw = -0.55;
      player.shot.pitch = 0.08;
      player.updateCamera(0);
    },
    triggerToolbox() {
      ruinThrone.triggerOpen();
    },
    spawnEasterEgg() {
      easterEgg?.enableEgg();
    },
    triggerSteelEgg() {
      easterEgg?.enableEgg();
      easterEgg?.pressButton();
    },
  };

  let activeNameTag = null;
  let chengYeNameTimer = -1;

  const prepareRender = createRenderGate({
    hud,
    scene,
    renderer,
    camera: player.camera,
    models: [
      { label: '狐狸', load: fox.load },
      { label: '程野', load: chengYe.load },
      ...terrainLoads,
      ...ruinThrone.loads,
      ...(easterEgg?.loads ?? []),
    ],
  });

  return {
    scene,
    look,
    interactions: [...(easterEgg?.interactions ?? []), chengYeInteraction, ...ruinThrone.interactions,
      ...(returnTarget ? [returnTarget] : []), ...(portal ? [portal.interaction] : [])],
    prepareRender,
    enter() {
      clock.value = 0;
      activeNameTag = null;
      chengYeNameTimer = -1;
      chengYeLine = -1;
      chengYeDone = false;
      hud?.setNpcName(null);
      hud?.setDialogue(null);
      player.place({
        actor: fox.root,
        ground: combinedGround,
        groundFollow: 0.22,
        x: 0.0,
        z: 9.5,
        heading: -0.06,
        yaw: -0.08,
        pitch: 0.11,
        height: 0.78,
        distance: 3.6,
        side: 0,
        lead: 0.45,
        walkSpeed: FOX_WALK_SPEED,
        sprintMultiplier: 1.4,
        curvedSteering: true,
      });
      window.__an = debugApi;
    },
    canMove: () => !ruinThrone.busy && !easterEgg?.isPressing?.(),
    constrain(position, previous) {
      constrain(position);
      ruinThrone.constrain(position, previous);
      easterEgg?.constrain(position, previous);
      portal?.constrain(position, previous);
      // 程野实体防穿模
      const dx = position.x - CHENGYE_POS.x;
      const dz = position.z - CHENGYE_POS.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.78 && d > 1e-4) {
        position.x = CHENGYE_POS.x + (dx / d) * 0.78;
        position.z = CHENGYE_POS.z + (dz / d) * 0.78;
      }
    },
    update(delta, active) {
      const step = Math.min(delta, 0.05);
      clock.value += step;
      potatoTree?.update(clock.value);
      easterEgg?.update(step);
      const mealStep = ruinThrone.update(step, active);
      portal?.update(step, active && ruinThrone.getPhase() === 'throne_ready');
      fox.update({
        delta: step,
        speed: mealStep ? mealStep.speed : player.speed,
        eatPose: mealStep?.eatPose ?? null,
        onPawContact: leavePawPrint,
      });

      if (active) {
        const distTree = Math.hypot(
          player.position.x - POTATO_TREE_POS.x,
          player.position.z - POTATO_TREE_POS.z
        );
        const distChengYe = Math.hypot(
          player.position.x - CHENGYE_POS.x,
          player.position.z - CHENGYE_POS.z
        );

        // 走远后自动收起未说完的程野对话框
        if (chengYeLine >= 0 && distChengYe > 6.5) {
          chengYeLine = -1;
          hud?.setDialogue(null);
        }

        const chengYeVisible = chengYe.load.ready && chengYe.root.children.length > 0;
        const treeVisible = potatoTree.load.ready && potatoTree.group.children.length > 0;

        // 靠近程野时触发“程野”名字淡入并慢慢淡出（0.8s 淡入 -> 1.6s 停留 -> 2.6s 缓慢淡出消失）
        if (chengYeVisible && distChengYe < 5.8 && chengYeNameTimer < 0) {
          chengYeNameTimer = 0;
        }
        if (chengYeVisible && chengYeNameTimer >= 0 && chengYeNameTimer < 5.0) {
          chengYeNameTimer += step;
          const fadeIn = T.MathUtils.clamp(chengYeNameTimer / 0.8, 0, 1);
          const fadeOut = 1 - T.MathUtils.clamp((chengYeNameTimer - 2.4) / 2.6, 0, 1);
          const opacity = Math.min(fadeIn, fadeOut);
          if (opacity > 0.005) {
            hud?.setNpcName('程野', opacity);
            activeNameTag = '程野';
          } else if (activeNameTag === '程野') {
            hud?.setNpcName(null);
            activeNameTag = null;
          }
        } else if (treeVisible && distTree < 5.6) {
          const opacity = T.MathUtils.clamp((5.6 - distTree) / 1.8, 0, 1);
          hud?.setNpcName('土豆树', opacity);
          activeNameTag = '土豆树';
        } else if (activeNameTag) {
          hud?.setNpcName(null);
          activeNameTag = null;
        }
      }
    },
    dispose() {
      if (window.__an === debugApi) delete window.__an;
      fox.load.cancel?.();
      chengYe.cancel?.();
      cancelTerrain?.();
      hud?.setSceneLoading(null);
      hud?.setNpcName(null);
      hud?.setDialogue(null);
      easterEgg?.dispose?.();
      portal?.dispose();
      ruinThrone.dispose();
      disposeScene(scene);
    },
  };
}
