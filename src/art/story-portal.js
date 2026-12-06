import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createDoor } from './door.js';
import {
  SONG_DOOR_FRAME_HALF_WIDTH, SONG_OPENING_BOTTOM, SONG_OPENING_HALF_WIDTH, SONG_OPENING_TOP,
} from './song-door.js';

const PASSAGE_HALF_WIDTH = SONG_OPENING_HALF_WIDTH - .066;
const FRAME_HALF_WIDTH = SONG_DOOR_FRAME_HALF_WIDTH + .06;
const FRAME_DEPTH = .15;
// The fox's nose extends about .44 m ahead of its movement origin.
const CLOSED_LEAF_CLEARANCE = .54;
const FOX_BODY_CENTER = .23;
const MAX_WALK_STEP = .35;

// The frame's local +Z side is the front, including for the rotated snow door.
function crossedThreshold(position, previous) {
  if (previous.z <= 0 || position.z > 0 || position.distanceToSquared(previous) > MAX_WALK_STEP ** 2) return false;
  const fraction = previous.z / (previous.z - position.z);
  const x = T.MathUtils.lerp(previous.x, position.x, fraction);
  const y = T.MathUtils.lerp(previous.y, position.y, fraction) + FOX_BODY_CENTER;
  return Math.abs(x) < PASSAGE_HALF_WIDTH && y >= SONG_OPENING_BOTTOM && y <= SONG_OPENING_TOP;
}

export function createStoryPortal(scene, { x, y, z, yaw = 0, onCross }) {
  const door = createDoor(scene, x, y, z, false, { warmReveal: false });
  const root = door.group;
  root.name = '末杯回岛木门';
  root.rotation.y = yaw;
  root.updateMatrixWorld(true);

  const worldToFrame = root.matrixWorld.clone().invert();
  const current = new T.Vector3();
  const prior = new T.Vector3();
  const eye = new T.Vector3();
  let crossed = false;

  return {
    canOpen(player) {
      if (door.opened || !player.enabled || !door.within(player.position)) return false;
      current.copy(player.position).applyMatrix4(worldToFrame);
      player.camera.getWorldPosition(eye).applyMatrix4(worldToFrame);
      return current.z > 0 && eye.z > 0;
    },
    open: door.open,
    constrain(position, previous) {
      current.copy(position).applyMatrix4(worldToFrame);
      prior.copy(previous).applyMatrix4(worldToFrame);
      const side = prior.z < 0 ? -1 : 1;
      const walkable = door.walkable;
      const depth = walkable ? FRAME_DEPTH : CLOSED_LEAF_CLEARANCE;
      if (current.z * side >= depth || current.z * side > prior.z * side) return;

      // Inspect the segment at the face as well as the final position so
      // diagonal movement can't skip the closed leaf or clip a jamb.
      const fraction = current.z === prior.z ? 1 :
        T.MathUtils.clamp((side * depth - prior.z) / (current.z - prior.z), 0, 1);
      const faceX = T.MathUtils.lerp(prior.x, current.x, fraction);
      if (Math.min(Math.abs(faceX), Math.abs(current.x)) >= FRAME_HALF_WIDTH) return;
      if (side > 0 && walkable &&
          Math.max(Math.abs(faceX), Math.abs(current.x)) < PASSAGE_HALF_WIDTH) return;

      if (Math.abs(prior.z) < depth && Math.abs(prior.x) >= FRAME_HALF_WIDTH) {
        current.x = Math.sign(prior.x) * FRAME_HALF_WIDTH;
      } else {
        current.z = side * depth;
      }
      position.copy(current).applyMatrix4(root.matrixWorld);
    },
    update(delta, active, player) {
      if (!active) return;
      const walkable = door.walkable;
      door.update(delta);
      if (!walkable || crossed || !player.enabled) return;
      current.copy(player.position).applyMatrix4(worldToFrame);
      prior.copy(player.previous).applyMatrix4(worldToFrame);
      if (crossedThreshold(current, prior)) {
        crossed = true;
        onCross();
      }
    },
    dispose() {
      root.removeFromParent();
      disposeScene(root);
    },
  };
}
