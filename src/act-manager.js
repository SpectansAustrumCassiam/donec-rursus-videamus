import { InteractionTargeting } from './interaction-targeting.js';
import { recordTiming } from './perf-timing.js';

const FADE_SECONDS = 0.85;

export class ActManager {
  constructor(factories, context) {
    this.factories = factories;
    this.context = context;
    this.phase = 'idle';
    this.opacity = 0;
    this.currentId = null;
    this.fromAct = null;
    this.transitionStart = null;
    // 跨幕持久的全局游戏状态（切换场景绝不清空）
    this.gameState = {
      beachTitleShown: false,
    };
    this.targeting = new InteractionTargeting();
  }

  enter(id, { fromAct = null } = {}) {
    const { hud, player } = this.context;
    player.enabled = false;
    this.current?.dispose();
    hud.reset(id);
    this.fromAct = fromAct;
    this.currentId = id;
    if (this.transitionStart === null) this.transitionStart = performance.now();
    this.context.cupJourney.enter(id);
    const actContext = {
      ...this.context,
      fromAct,
      fromKongshui: fromAct === 'kongshui',
      gameState: this.gameState,
    };
    // 从工厂重建整幕，园林回到红沙滩时，指向、凝视计时和黑场也随之重置，但 gameState 保持持久。
    this.current = this.factories[id](actContext);
    this.revealed = false;
    this.current.enter();
    this.current.scene.updateMatrixWorld(true);
    player.updateCamera(0);
  }

  goTo(id) {
    if (this.phase !== 'idle' || !this.factories[id]) return;
    this.next = id;
    this.nextFromAct = this.currentId;
    this.phase = 'out';
    this.transitionStart = performance.now();
    this.opacity = Math.max(this.opacity, this.context.hud.darkness);
    this.context.hud.setInteraction(null);
    this.context.player.enabled = false;
    this.context.player.clearInput();
  }

  get canRenderScene() {
    return Boolean(this.current && (this.phase !== 'in' || this.revealed));
  }

  findInteraction() {
    const { player } = this.context;
    if (this.phase !== 'idle' || !player.enabled || !this.current.canMove()) return null;
    return this.targeting.find(player, this.current.interactions);
  }

  interact() {
    if (this.phase === 'idle' && this.current?.onInteract?.()) return;
    const { hud } = this.context;
    const target = this.findInteraction();
    if (!target || target !== hud.interaction) {
      hud.setInteraction(target);
      return;
    }
    target.activate();
    hud.setInteraction(this.findInteraction());
  }

  update(delta, playing, frameSeconds = delta) {
    // 切幕黑幕淡入淡出使用有界真实帧间隔，避免弱机低帧下被 delta<=0.06 拖成假死，
    // 同时仍严格遵守 prepareRender() 渲染就绪门槛。
    const fadeStep = Math.min(Math.max(frameSeconds, delta), 0.85);
    if (playing && this.phase === 'out') {
      this.opacity = Math.min(1, this.opacity + fadeStep / FADE_SECONDS);
      if (this.opacity === 1) {
        this.enter(this.next, { fromAct: this.nextFromAct });
        this.phase = 'in';
      }
    } else if (playing && this.phase === 'in' && this.current.prepareRender?.() !== false) {
      if (!this.revealed) {
        this.revealed = true;
        this.current.scene.updateMatrixWorld(true);
        this.context.player.updateCamera(0);
        // Draw the first complete frame behind the fully opaque curtain.
      } else {
        this.opacity = Math.max(0, this.opacity - fadeStep / FADE_SECONDS);
      }
      if (this.opacity === 0) {
        this.phase = 'idle';
        if (this.transitionStart !== null) {
          recordTiming('transition', `act:${this.currentId}`, performance.now() - this.transitionStart);
          this.transitionStart = null;
        }
      }
    }
    const active = playing && this.phase === 'idle';
    const player = this.context.player;
    player.enabled = active && this.current.canMove();
    player.update(delta, this.current.constrain);
    this.current.update(delta, active, frameSeconds);
    this.context.hud.setInteraction(this.findInteraction());
    this.context.hud.render(playing && this.phase === 'idle', player.enabled, this.opacity, delta);
  }
}

export function disposeScene(scene) {
  // 场景内共享的材质、程序纹理、实例缓冲和阴影贴图只释放一次。
  const resources = new Set();
  scene.traverse((node) => {
    if (node.isInstancedMesh || node.isLight && node.shadow) resources.add(node);
    if (node.geometry) resources.add(node.geometry);
    if (Array.isArray(node.userData?.extraTextures)) {
      for (const tex of node.userData.extraTextures) if (tex?.isTexture) resources.add(tex);
    }
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material || resources.has(material)) continue;
      resources.add(material);
      for (const property of Object.values(material)) if (property?.isTexture) resources.add(property);
      for (const uniform of Object.values(material.uniforms || {})) {
        if (uniform.value?.isTexture) resources.add(uniform.value);
      }
    }
  });
  if (scene.background?.isTexture) resources.add(scene.background);
  if (scene.environment?.isTexture) resources.add(scene.environment);
  resources.forEach((resource) => resource.dispose());
  scene.clear();
}
