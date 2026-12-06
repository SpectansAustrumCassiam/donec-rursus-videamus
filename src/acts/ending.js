import { Color, Scene } from 'three';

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
    },
    canMove: () => false,
    constrain() {},
    update() {},
  };
}
