import { MathUtils, Quaternion, Vector3 } from 'three';

const pawChains = [
  {
    name: 'hL', front: false, index: 2, x: -.035, z: .030,
    names: ['bone_29', 'tripo1_Left_Limb_0', 'tripo1_Left_Limb_1', 'tripo1_Left_Limb_2'],
  },
  {
    name: 'fL', front: true, index: 0, x: -.03, z: -.233,
    names: ['tripo0_Left_Limb_0', 'tripo0_Left_Limb_1', 'tripo0_Left_Limb_2', 'tripo0_Left_Limb_3', 'tripo0_Left_Limb_4'],
  },
  {
    name: 'hR', front: false, index: 3, x: .035, z: .030,
    names: ['tripo1_Right_Limb_0', 'tripo1_Right_Limb_1', 'tripo1_Right_Limb_2', 'tripo1_Right_Limb_3', 'tripo1_Right_Limb_4'],
  },
  {
    name: 'fR', front: true, index: 1, x: .03, z: -.233,
    names: ['tripoSpine_2', 'tripo0_Right_Limb_0', 'tripo0_Right_Limb_1', 'tripo0_Right_Limb_2', 'tripo0_Right_Limb_3'],
  },
];

const up = new Vector3(0, 1, 0);
const lateral = new Vector3(1, 0, 0);
const front = new Vector3(0, 0, -1);
const back = new Vector3(0, 0, 1);
const lengthMargin = .0005;

// A three-link chain uses the scapula (fore) or the hock (hind) to extend the
// reachable arc before solving the remaining two links. The bend directions
// are sagittal, so a stance cannot accidentally turn the hocks outwards.
function limitLink(origin, desired, goal, length, reach, minLimit = false) {
  const distanceSq = desired.distanceToSquared(goal);
  if (minLimit ? distanceSq >= reach ** 2 : distanceSq <= reach ** 2) return desired;
  const axis = goal.clone().sub(origin);
  const distance = axis.length();
  if (distance < 1e-6) return desired;
  axis.divideScalar(distance);
  const cosine = MathUtils.clamp((distance ** 2 + length ** 2 - reach ** 2) / (2 * distance * length), -1, 1);
  const side = desired.clone().sub(origin);
  side.addScaledVector(axis, -side.dot(axis));
  if (side.lengthSq() < 1e-9) side.copy(up).addScaledVector(axis, -up.dot(axis));
  return desired.copy(origin).addScaledVector(axis, length * cosine)
    .addScaledVector(side.normalize(), length * Math.sqrt(1 - cosine ** 2));
}

function worldRotation(bone, wanted) {
  bone.parent.getWorldQuaternion(bone.quaternion).invert().multiply(wanted);
}

function pointBone(bone, child, position) {
  const origin = bone.getWorldPosition(new Vector3());
  const from = child.getWorldPosition(new Vector3()).sub(origin).normalize();
  const to = position.clone().sub(origin).normalize();
  const rotation = new Quaternion().setFromUnitVectors(from, to).multiply(bone.getWorldQuaternion(new Quaternion()));
  worldRotation(bone, rotation);
}

function bendTwoLinks(start, knee, end, goal, pole, l1, l2) {
  const base = start.getWorldPosition(new Vector3());
  const axis = goal.clone().sub(base);
  const distance = axis.length();
  if (distance < 1e-6) return;
  axis.divideScalar(distance);
  const reach = MathUtils.clamp(distance, Math.abs(l1 - l2) + lengthMargin, l1 + l2 - lengthMargin);
  const along = (l1 * l1 + reach * reach - l2 * l2) / (2 * reach);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const elbow = base.clone().addScaledVector(axis, along)
    .addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
  pointBone(start, knee, elbow);
  pointBone(knee, end, base.addScaledVector(axis, reach));
}

function soleGeometry(actor, mesh, foot, next, joints, indexSet) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const indices = new Set(joints.slice(-2).map(joint => mesh.skeleton.bones.indexOf(joint)));
  const point = new Vector3();
  const candidates = [];
  for (const v of indexSet) {
    let weight = 0;
    for (let i = 0; i < 4; i++) {
      if (indices.has(skinIndex.getComponent(v, i))) weight += skinWeight.getComponent(v, i);
    }
    if (weight < .55) continue;
    actor.worldToLocal(mesh.getVertexPosition(v, point).applyMatrix4(mesh.matrixWorld));
    if (point.y < .023) candidates.push({ v, weight, point: point.clone() });
  }
  candidates.sort((a, b) => a.point.y - b.point.y);
  const strong = candidates.filter(item => item.weight > .97);
  const samples = (strong.length >= 10 ? strong : candidates).slice(0, 36);
  if (!samples.length) return null;
  const center = new Vector3();
  for (const item of samples) center.add(item.point);
  center.multiplyScalar(1 / samples.length).y = samples[0].point.y;
  // A grounded heel lift pivots around the leading edge of the pad.
  const frontEdge = samples.reduce((front, item) => item.point.z < front.z ? item.point : front, samples[0].point);
  const toePivot = new Vector3(frontEdge.x, center.y, frontEdge.z);
  const toe = next ? actor.worldToLocal(next.getWorldPosition(point)) : center.clone();
  const joint = actor.worldToLocal(foot.getWorldPosition(new Vector3()));
  const direction = toe.sub(joint);
  const correction = Math.atan2(direction.x, -direction.z);
  const orientation = actor.getWorldQuaternion(new Quaternion()).invert().multiply(foot.getWorldQuaternion(new Quaternion()));
  orientation.premultiply(new Quaternion().setFromAxisAngle(up, correction));
  return {
    soleOffset: foot.worldToLocal(actor.localToWorld(center)),
    toeOffset: foot.worldToLocal(actor.localToWorld(toePivot)),
    orientation,
    samples: samples.map(item => item.v),
  };
}

export function bindFoxPaws(actor, model) {
  const mesh = model.getObjectByProperty('isSkinnedMesh', true);
  if (!mesh) return null;
  actor.updateWorldMatrix(true, false);
  actor.updateMatrixWorld(true);
  const indexSet = new Set(mesh.geometry.index.array);
  const legs = pawChains.map(spec => {
    const chain = spec.names.map(name => model.getObjectByName(name));
    if (chain.some(joint => !joint)) return null;
    const [first, second, third, foot, toe] = chain;
    const sole = soleGeometry(actor, mesh, foot, toe, chain, indexSet);
    if (!sole) return null;
    const positions = chain.map(joint => joint.getWorldPosition(new Vector3()));
    const lengths = positions.slice(1).map((point, i) => point.distanceTo(positions[i]));
    const column = actor.worldToLocal(positions[spec.front ? 1 : 0].clone());
    const standingPad = sole.soleOffset.clone().applyQuaternion(sole.orientation).add(column);
    return {
      ...spec, ...sole, mesh, first, second, third, foot, lengths,
      idleX: standingPad.x, idleZ: standingPad.z,
      shoulderOffset: first.worldToLocal(positions[1].clone()),
      bind: chain.slice(0, 4).map(bone => ({ bone, rotation: bone.quaternion.clone() })),
      plant: new Vector3(), goal: new Vector3(), start: new Vector3(), end: new Vector3(),
      holdYaw: 0, startYaw: 0, goalYaw: 0, goalPitch: 0, startPitch: 0,
      step: null, seatStart: new Vector3(), gaitPlanted: false,
    };
  });
  return legs.some(leg => !leg) ? null : legs;
}

function getFootRotation(leg) {
  const pawHeading = new Quaternion().setFromAxisAngle(up, leg.goalYaw);
  const pitch = new Quaternion().setFromAxisAngle(lateral, leg.goalPitch);
  return pawHeading.multiply(pitch).multiply(leg.orientation);
}

function getFootPosition(leg, pawRotation) {
  const flat = new Quaternion().setFromAxisAngle(up, leg.goalYaw).multiply(leg.orientation);
  // Lock the original toe position through push-off, including its yaw.
  return leg.goal.clone()
    .add(leg.toeOffset.clone().sub(leg.soleOffset).applyQuaternion(flat))
    .sub(leg.toeOffset.clone().applyQuaternion(pawRotation));
}

export function foxPawReach(leg, heading) {
  const hip = leg.first.getWorldPosition(new Vector3());
  const position = getFootPosition(leg, getFootRotation(leg));
  const radius = leg.lengths[0] + leg.lengths[1] + leg.lengths[2] - .005;
  const delta = position.sub(hip);
  const height = -delta.y;
  delta.y = 0;
  const along = delta.dot(heading);
  const sideSq = Math.max(0, delta.lengthSq() - along * along);
  return { along, height, availableSq: radius ** 2 - sideSq };
}

export function poseFoxPaw(leg, actorYaw, ground, seat) {
  const { first, second, third, foot, goal, lengths } = leg;
  const [a, b, c] = lengths;
  const bodyHeading = new Quaternion().setFromAxisAngle(up, actorYaw);
  const pawRotation = getFootRotation(leg);
  const position = getFootPosition(leg, pawRotation);
  const pole = (leg.front ? back : front).clone().applyQuaternion(bodyHeading);
  const base = first.getWorldPosition(new Vector3());

  function solve() {
    if (leg.front) {
      first.quaternion.copy(leg.bind[0].rotation);
      const neutral = first.localToWorld(leg.shoulderOffset.clone());
      const shoulder = limitLink(base, neutral, position, a, b + c - lengthMargin);
      // Let the shoulder travel during swing to avoid an over-folded elbow
      // when the body is low and the wrist is tucked.
      if (leg.step?.mode === 'walk') {
        const minReach = Math.sqrt(b * b + c * c + 2 * b * c * Math.cos(MathUtils.degToRad(102)));
        limitLink(base, shoulder, position, a, minReach, true);
      }
      pointBone(first, second, shoulder);
      bendTwoLinks(second, third, foot, position, pole.clone(), b, c);
    } else {
      const behind = MathUtils.lerp(.044, .079, seat);
      const boneBack = back.clone().applyQuaternion(bodyHeading);
      const tiltZ = Math.min(behind, .9 * c);
      const hock = position.clone().addScaledVector(boneBack, tiltZ);
      hock.y += Math.sqrt(c ** 2 - tiltZ ** 2);
      limitLink(position, hock, base, c, a + b - lengthMargin);
      bendTwoLinks(first, second, third, hock, pole.clone(), a, b);
      pointBone(third, foot, position);
    }
    worldRotation(foot, pawRotation);
    foot.updateWorldMatrix(true, true);
  }

  solve();
  // Measure the actual skinned sole, not the joint origin. The mesh's left
  // and right pads differ a few millimeters even in the exported bind pose.
  const point = new Vector3();
  let minGap = Infinity;
  const groundGoal = ground(goal.x, goal.z);
  const clearance = goal.y - groundGoal;
  for (const index of leg.samples) {
    leg.mesh.getVertexPosition(index, point).applyMatrix4(leg.mesh.matrixWorld);
    minGap = Math.min(minGap, point.y - ground(point.x, point.z));
  }
  if (Math.abs(clearance - minGap) > .0003) {
    position.y += MathUtils.clamp(clearance - minGap, -.022, .032);
    solve();
  }
}
