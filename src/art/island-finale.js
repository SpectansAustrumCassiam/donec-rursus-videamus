import { MathUtils, Vector3 } from 'three';

const STAND_END = 2.55;
const BLACK_START = 5.5;
const BLACK_END = 8.65;
const MESSAGE_END = 12.75;

export function createIslandFinale({ player, hud, goTo, cupJourney }, fox, ground) {
  // The raised part of the existing stone path, where the first door stood.
  const crest = new Vector3(0, ground(0, -3.35), -3.35);
  const eye = new Vector3(-2.25, crest.y + 1.45, crest.z + 3.25);
  const composition = new Vector3(.42, crest.y + .43, crest.z - .9);
  const horizon = new Vector3(20, crest.y + 1.2, -125);
  let elapsed = null;
  let finished = false;

  return {
    get running() { return elapsed !== null; },
    start() {
      if (elapsed !== null) return;
      elapsed = 0;
      cupJourney.finish();
      player.clearInput();
      player.enabled = false;
      player.position.copy(crest);
      player.previous.copy(crest);
      fox.root.position.copy(crest);
      fox.root.rotation.set(0, -.16, 0);
    },
    update(delta, active) {
      if (elapsed === null) return;
      if (active) elapsed += delta;
      const lie = elapsed >= STAND_END;
      fox.update({ delta, speed: 0, lie, lookAt: lie ? null : horizon });
      const camera = player.camera;
      camera.position.copy(eye);
      camera.lookAt(composition);
      camera.updateMatrixWorld(true);
      hud.setBlackout(MathUtils.smoothstep(elapsed, BLACK_START, BLACK_END), 0);
      hud.setEndingTitle(MathUtils.smoothstep(elapsed, BLACK_END, BLACK_END + .65));
      if (elapsed >= MESSAGE_END && !finished) {
        finished = true;
        goTo('ending');
      }
    },
  };
}
