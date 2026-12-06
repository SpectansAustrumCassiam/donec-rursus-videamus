import { InteractionPrompt } from './interaction-prompt.js';

// 交互按钮和黑场共用一个状态入口，切幕时一起清空，不会把上一幕的动作带过去。
export class Hud {
  constructor() {
    this.prompt = new InteractionPrompt(document.querySelector('#interaction-prompt'));
    this.interaction = null;
    this.aim = document.querySelector('#aim');
    this.veil = document.querySelector('#veil');
    this.storyTitle = document.querySelector('#story-title');
    this.endingTitle = document.querySelector('#ending-title');
    this.npcName = document.querySelector('#npc-name');
    this.dialogue = document.querySelector('#dialogue');
    this.dialogueSpeaker = document.querySelector('#dialogue-speaker');
    this.dialogueLine = document.querySelector('#dialogue-line');
    this.dialogueNext = document.querySelector('#dialogue-next');
    this.stick = document.querySelector('#stick');
    this.hint = document.querySelector('#hint');
    this.pause = document.querySelector('#pause');
    this.world = document.querySelector('#world');
    this.sceneLoading = document.querySelector('#scene-loading');
    this.sceneLoadingText = this.sceneLoading.querySelector('span');
    this.sceneLoadingRetry = this.sceneLoading.querySelector('button');
  }

  reset(id) {
    this.setInteraction(null);
    this.setGaze(false);
    this.setBlackout(0, 0);
    this.setStoryTitle(0);
    this.setEndingTitle(0);
    this.setNpcName(null);
    this.setDialogue(null);
    this.hintTime = id === 'island' ? 7 : 0;
    const places = {
      island: '狐狸醒来的岛屿',
      beach: '深红色的海滩',
      beach_jiangan: '深红色的海滩',
      garden: '晨间草地与苏州园林',
      snow: '云海雪峰红树',
      kongshui: '空水（狐狸的梦）',
      an: '岸',
      storm_island: '暴雨小岛',
      ending: '游戏结束',
    };
    this.world.setAttribute('aria-label', places[id] ?? '空水');
  }

  setInteraction(target) {
    if (this.interaction === target) return;
    this.interaction = target;
    if (target) this.prompt.setLabel(target.label);
    this.prompt.setVisible(Boolean(target));
  }

  setGaze(visible, progress = 0) {
    this.gazeVisible = visible;
    this.aim.classList.toggle('tracking', progress > 0);
    if (progress > 0) this.aim.style.setProperty('--sweep', Math.min(1, progress) * 360 + 'deg');
  }

  setBlackout(amount, blur) {
    this.darkness = amount;
    if (amount > 0) this.veil.setAttribute('data-story', '');
    this.world.style.filter = blur > 0.06 ? 'blur(' + blur.toFixed(2) + 'px)' : '';
  }

  setStoryTitle(opacity) {
    this.storyTitle.hidden = opacity === 0;
    this.storyTitle.style.opacity = String(opacity);
  }

  setEndingTitle(opacity) {
    this.endingTitle.hidden = opacity === 0;
    this.endingTitle.style.opacity = String(opacity);
  }

  setSceneLoading(message, retry = null) {
    const text = retry ? '第二幕加载失败，点一下重试。' : message ?? '';
    if (this.sceneLoadingText.textContent !== text) this.sceneLoadingText.textContent = text;
    this.sceneLoading.hidden = !message;
    this.sceneLoadingRetry.hidden = !retry;
    this.sceneLoadingRetry.onclick = retry;
  }

  setNpcName(name, opacity = 1) {
    if (!this.npcName) return;
    if (!name || opacity <= 0.001) {
      this.npcName.hidden = true;
      this.npcName.style.opacity = '0';
      return;
    }
    if (this.npcName.textContent !== name) this.npcName.textContent = name;
    this.npcName.hidden = false;
    this.npcName.style.opacity = String(Math.min(1, Math.max(0, opacity)));
  }

  setDialogue(entry) {
    if (!this.dialogue) return;
    if (!entry) {
      this.dialogue.hidden = true;
      this.dialogue.style.opacity = '0';
      return;
    }
    this.dialogueSpeaker.textContent = entry.speaker || '';
    this.dialogueLine.textContent = entry.text || '';
    this.dialogue.hidden = false;
    this.dialogue.style.opacity = '1';
  }

  render(active, canMove, opacity, delta) {
    const fade = opacity * opacity * (3 - 2 * opacity);
    const cover = Math.max(this.darkness, fade);
    this.veil.style.opacity = String(cover);
    if (cover === 0) this.veil.removeAttribute('data-story');
    this.aim.hidden = !active || !this.gazeVisible;
    this.stick.hidden = !canMove;
    this.pause.hidden = !active || this.darkness > 0.5;
    this.hint.hidden = !canMove || this.hintTime <= 0 || Boolean(this.interaction);
    if (canMove) this.hintTime = Math.max(0, this.hintTime - delta);
  }
}
