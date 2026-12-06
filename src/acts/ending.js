import { Color, Scene } from 'three';
import { clearGameAssetCache } from '../asset-cache.js';

export function createEnding({ player, hud, cupJourney }) {
  const scene = new Scene();
  scene.name = '游戏结束';
  scene.background = new Color(0x000000);
  return {
    scene,
    interactions: [],
    enter() {
      cupJourney.finish();
      player.place({ ground: () => 0, x: 0, z: 0 });
      hud.setBlackout(1, 0);
      hud.setEndingTitle(1);
      // 终幕黑屏显示「游戏结束」时只异步清理本游戏这次下载的专用缓存，不删存档、不阻塞结尾
      void clearGameAssetCache();
    },
    canMove: () => false,
    constrain() {},
    update() {},
  };
}
