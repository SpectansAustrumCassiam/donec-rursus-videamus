import { MathUtils, Quaternion, Vector3 } from 'three';

const STAND_DISTANCE = .355;
const ALIGN_SPEED = .68;
const TURN = .3;
const LOWER = .8;
const PRESS = .88;
const HOLD = .96;
const RELEASE = 1.1;
const FINISH = 1.5;
const DEPTH = .01;
const UP = new Vector3(0, 1, 0);
const stopped = { depression: 0, pressed: false, finished: false };
const easing = (time, start, end) => MathUtils.smoothstep(time, start, end);
const shortest = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const positionOf = bone => bone.getWorldPosition(new Vector3());

function setWorldRotation(bone, rotation) {
  bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert().multiply(rotation));
}

function aimBone(bone, child, target) {
  const origin = positionOf(bone);
  const from = positionOf(child).sub(origin).normalize();
  const to = target.clone().sub(origin).normalize();
  const swing = new Quaternion().setFromUnitVectors(from, to);
  setWorldRotation(bone, swing.multiply(bone.getWorldQuaternion(new Quaternion())));
}

function twoJointBend(base, goal, first, second, pole) {
  const direction = goal.clone().sub(base);
  const span = direction.length();
  if (span < .00001) return null;
  direction.divideScalar(span);
  const length = MathUtils.clamp(span, Math.abs(first - second) + .00001, first + second - .00001);
  const along = (first ** 2 + length ** 2 - second ** 2) / (2 * length);
  const bend = pole.clone().addScaledVector(direction, -pole.dot(direction)).normalize();
  return base.clone().addScaledVector(direction, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, first ** 2 - along ** 2)));
}

function bindPose(root) {
  const get = name => root.getObjectByName(name);
  const spine = get('tripoSpine_0');
  const neckBase = get('tripoHead_0');
  const neckMid = get('tripoHead_1');
  const head = get('tripoHead_2');
  const muzzle = get('tripoHead_3');
  const hips = [get('bone_29'), get('tripo1_Right_Limb_0')];
  const forelegs = [
    ['tripo0_Left_Limb_1', 'tripo0_Left_Limb_2', 'tripo0_Left_Limb_3'],
    ['tripo0_Right_Limb_0', 'tripo0_Right_Limb_1', 'tripo0_Right_Limb_2'],
  ].map(names => names.map(get));
  const mesh = root.getObjectByProperty('isSkinnedMesh', true);
  if (!mesh || ![spine, neckBase, neckMid, head, muzzle, ...hips, ...forelegs.flat()].every(Boolean)) return null;

  // Bind the real skinned muzzle tip. The muzzle joint itself is well behind the nose.
  root.updateMatrixWorld(true);
  const muzzleIndex = mesh.skeleton.bones.indexOf(muzzle);
  const origin = positionOf(head);
  const ahead = positionOf(muzzle).sub(origin).normalize();
  const side = new Vector3().crossVectors(ahead, UP).normalize();
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const point = new Vector3(), nose = new Vector3();
  let farthest = -Infinity;
  for (let index = 0; index < position.count; index++) {
    let weight = 0;
    for (let channel = 0; channel < 4; channel++) {
      if (skinIndex.getComponent(index, channel) === muzzleIndex) weight += skinWeight.getComponent(index, channel);
    }
    if (weight < .5) continue;
    mesh.getVertexPosition(index, point).applyMatrix4(mesh.matrixWorld).sub(origin);
    const score = point.dot(ahead) - .32 * Math.abs(point.dot(side));
    if (score > farthest) {
      farthest = score;
      nose.copy(point).add(origin);
    }
  }
  if (farthest === -Infinity) return null;
  return { spine, neckBase, neckMid, head, hips, forelegs, nose: head.worldToLocal(nose) };
}

function lowerToButton(rig, contact, heading, blend) {
  const { spine, neckBase, neckMid, head, hips, forelegs, nose } = rig;
  const right = new Vector3(1, 0, 0).applyAxisAngle(UP, heading);
  const forward = new Vector3(0, 0, -1).applyAxisAngle(UP, heading);
  const chest = positionOf(spine);
  const hinge = positionOf(hips[0]).lerp(positionOf(hips[1]), .5);
  hinge.y = chest.y;
  const base = positionOf(neckBase);
  const mid = positionOf(neckMid);
  const occiput = positionOf(head);
  const originalHead = head.getWorldQuaternion(new Quaternion());
  const originalSpine = spine.getWorldQuaternion(new Quaternion());
  const neckLengthA = base.distanceTo(mid), neckLengthB = mid.distanceTo(occiput);
  const noseVector = head.localToWorld(nose.clone()).sub(occiput);
  const noseLength = noseVector.length();
  const originalDirection = noseVector.normalize();
  const tilt = new Quaternion();

  // Find a neck bend with the chest hinging over the planted forepaws.
  // Small natural changes in the local snow height are absorbed by the bow.
  let best, bestScore = Infinity;
  for (const chestPitch of [.46, .52, .58, .64, .70, .76, .82]) {
    tilt.setFromAxisAngle(right, -chestPitch);
    const lowered = base.clone().sub(hinge).applyQuaternion(tilt).add(hinge);
    for (const snoutPitch of [.76, .88, 1, 1.12, 1.24, 1.36]) {
      const direction = forward.clone().multiplyScalar(Math.cos(snoutPitch));
      direction.y = -Math.sin(snoutPitch);
      const target = contact.clone().addScaledVector(direction, -noseLength);
      const span = lowered.distanceTo(target);
      if (target.y > lowered.y || span > neckLengthA + neckLengthB - .001) continue;
      const score = Math.abs(span - (neckLengthA + neckLengthB) * .82)
        + .034 * Math.abs(chestPitch - .52) + .023 * Math.abs(snoutPitch - 1.24);
      if (score < bestScore) {
        bestScore = score;
        best = { chestPitch, lowered, target, direction };
      }
    }
  }
  if (!best) return;

  const planted = forelegs.map(([shoulder, elbow, wrist]) => {
    const a = positionOf(shoulder), b = positionOf(elbow), c = positionOf(wrist);
    return {
      shoulder, elbow, wrist, point: c, rotation: wrist.getWorldQuaternion(new Quaternion()),
      upper: a.distanceTo(b), lower: b.distanceTo(c), pole: b.sub(a),
    };
  });
  const controlled = [spine, neckBase, neckMid, head];
  const straight = controlled.map(bone => bone.quaternion.clone());
  const spineStart = spine.position.clone();

  tilt.setFromAxisAngle(right, -best.chestPitch);
  spine.position.copy(spine.parent.worldToLocal(chest.sub(hinge).applyQuaternion(tilt).add(hinge)));
  setWorldRotation(spine, tilt.multiply(originalSpine));
  const neckPole = forward.clone().add(UP);
  const bend = twoJointBend(best.lowered, best.target, neckLengthA, neckLengthB, neckPole);
  aimBone(neckBase, neckMid, bend);
  aimBone(neckMid, head, best.target);
  const look = new Quaternion().setFromUnitVectors(originalDirection, best.direction);
  setWorldRotation(head, look.multiply(originalHead));

  spine.position.lerp(spineStart, 1 - blend);
  controlled.forEach((bone, index) => bone.quaternion.slerp(straight[index], 1 - blend));

  // The forequarters dip; the paw anchors and their world rotations stay on the snow.
  for (const leg of planted) {
    const elbow = twoJointBend(positionOf(leg.shoulder), leg.point, leg.upper, leg.lower, leg.pole);
    if (!elbow) continue;
    aimBone(leg.shoulder, leg.elbow, elbow);
    aimBone(leg.elbow, leg.wrist, leg.point);
    setWorldRotation(leg.wrist, leg.rotation);
  }
  head.updateWorldMatrix(true, true);
}

export function createFoxButtonPress({ fox, player, ground, canStand }) {
  const actor = fox.root;
  const candidate = new Vector3(), step = new Vector3(), depressedContact = new Vector3();
  let rig, action;

  function alignment(contact) {
    const dx = player.position.x - contact.x;
    const dz = player.position.z - contact.z;
    if (dx * dx + dz * dz > 1 || !Number.isFinite(contact.y)) return null;
    const bearing = Math.atan2(dx, dz);
    for (const offset of [0, .25, -.25, .5, -.5, .78, -.78, 1.05, -1.05]) {
      const heading = bearing + offset;
      const x = contact.x + Math.sin(heading) * STAND_DISTANCE;
      const z = contact.z + Math.cos(heading) * STAND_DISTANCE;
      candidate.set(x, ground(x, z), z);
      if (Math.abs(candidate.y - contact.y) > .08 || !canStand(candidate, heading)) continue;
      let clear = true;
      for (let sample = 1; sample < 8; sample++) {
        step.lerpVectors(player.position, candidate, sample / 8);
        step.y = ground(step.x, step.z);
        if (!canStand(step)) {
          clear = false;
          break;
        }
      }
      if (clear) return { position: candidate.clone(), heading };
    }
    return null;
  }

  return {
    get active() { return Boolean(action); },
    get speed() { return action?.speed ?? 0; },
    canReach(contact) {
      if (action || !alignment(contact)) return false;
      rig ??= bindPose(actor);
      return Boolean(rig);
    },
    start(contact) {
      if (action) return false;
      const target = alignment(contact);
      if (!target) return false;
      rig ??= bindPose(actor);
      if (!rig) return false;
      const distance = Math.hypot(target.position.x - player.position.x, target.position.z - player.position.z);
      action = {
        target, start: player.position.clone(), startHeading: actor.rotation.y, emitted: false,
        alignTime: distance > .016 ? distance / ALIGN_SPEED : 0, time: 0, speed: 0,
      };
      return true;
    },
    prepare(delta) {
      if (!action) return;
      const { target, startHeading, alignTime } = action;
      action.time += delta;
      const time = action.time - alignTime;
      const turn = easing(action.time, 0, TURN);
      actor.rotation.y = startHeading + shortest(target.heading - startHeading) * turn;
      if (alignTime > 0 && time - delta < 0) {
        step.copy(player.position);
        player.position.lerpVectors(action.start, target.position, Math.min(1, action.time / alignTime));
        player.position.y = ground(player.position.x, player.position.z);
        actor.position.copy(player.position);
        action.speed = Math.hypot(step.x - player.position.x, step.z - player.position.z) / Math.max(.0001, delta);
      } else {
        action.speed = 0;
      }
    },
    update(delta, contact) {
      if (!action) return stopped;
      const time = action.time - action.alignTime;
      if (time >= FINISH - 1e-8) {
        action = null;
        return { depression: 0, pressed: false, finished: true };
      }
      if (time < TURN) return stopped;
      const blend = easing(time, TURN, LOWER) * (1 - easing(time, RELEASE, FINISH));
      const depression = DEPTH * easing(time, LOWER, PRESS) * (1 - easing(time, HOLD, RELEASE));
      depressedContact.copy(contact).y -= depression;
      lowerToButton(rig, depressedContact, action.target.heading, blend);
      const pressed = !action.emitted && time >= PRESS;
      if (pressed) action.emitted = true;
      return { depression, pressed, finished: false };
    },
  };
}
