import { Vector3 } from 'three';
import { createStoryPortal } from './story-portal.js';

export function createBranchPortal(scene, { player, goTo }, { x, y, z, yaw }) {
  let portal;
  const anchor = new Vector3(x, y, z);
  const available = () => portal?.canOpen(player) === true;
  return {
    interaction: {
      label: '开门',
      anchor,
      focus: anchor.clone().add(new Vector3(0, 1.12, 0)),
      available,
      activate() { if (available()) portal.open(); },
    },
    update(delta, active) {
      if (!portal && active && Math.hypot(player.position.x - x, player.position.z - z) < 18) {
        portal = createStoryPortal(scene, { x, y, z, yaw,
          onCross: () => goTo('storm_island') });
      }
      portal?.update(delta, active, player);
    },
    constrain(position, previous) { portal?.constrain(position, previous); },
    dispose() { portal?.dispose(); },
  };
}

export function returnToKongshui(x, y, z, goTo) {
  return {
    label: '返回空水',
    anchor: new Vector3(x, y, z),
    focus: new Vector3(x, y + .68, z),
    available: () => true,
    activate: () => goTo('kongshui'),
  };
}
