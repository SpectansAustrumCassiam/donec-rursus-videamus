import { MathUtils, Quaternion, Vector3 } from 'three';

export function createFoxSeatPose(fox, ground) {
  const right = new Vector3(1, 0, 0);
  const twist = new Quaternion(), bodyRotation = new Quaternion();
  const hip = new Vector3(), knee = new Vector3(), ankle = new Vector3();
  const target = new Vector3(), kneeTarget = new Vector3(), sole = new Vector3();
  const reach = new Vector3(), bend = new Vector3(), from = new Vector3(), to = new Vector3();
  const footRotation = new Quaternion(), worldRotation = new Quaternion();
  const parentRotation = new Quaternion(), correction = new Quaternion();
  let pose;

  function bind() {
    const pelvis = fox.getObjectByName('pelvis');
    const tail = fox.getObjectByName('tail1');
    const head = fox.getObjectByName('head');
    if (!pelvis || !tail || !head) return null;
    fox.getWorldQuaternion(bodyRotation).invert();
    const legs = [];
    for (const end of ['f', 'h']) for (const side of ['L', 'R']) {
      const upper = fox.getObjectByName(end + '_upper' + side);
      const lower = fox.getObjectByName(end + '_lower' + side);
      const foot = fox.getObjectByName(end + '_foot' + side);
      const rear = end === 'h';
      const support = rear ? fox.getObjectByName('h_toe' + side) : foot;
      if (!upper || !lower || !foot || !support) return null;
      const sign = side === 'L' ? -1 : 1;
      legs.push({
        upper, lower, foot, support,
        start: new Vector3(), goal: new Vector3(),
        stance: new Vector3(sign * (rear ? .096 : .067), 0, rear ? .212 : -.234),
        pole: new Vector3(sign * (rear ? .28 : .10), rear ? .5 : 0, rear ? -1 : 1),
        standRotation: bodyRotation.clone().multiply(foot.getWorldQuaternion(new Quaternion())),
        offset: rear ? new Vector3(0, .025, .018) : new Vector3(0, .08, .02),
      });
    }
    return {
      pelvis, tail, head, legs,
      pelvisY: pelvis.position.y, tailY: tail.position.y,
      pelvisRotation: pelvis.quaternion.clone(), headRotation: head.quaternion.clone(),
    };
  }

  function aim(bone, start, current, goal) {
    from.subVectors(current, start).normalize();
    to.subVectors(goal, start).normalize();
    correction.setFromUnitVectors(from, to);
    bone.getWorldQuaternion(worldRotation).premultiply(correction);
    bone.parent.getWorldQuaternion(parentRotation).invert();
    bone.quaternion.copy(parentRotation.multiply(worldRotation));
  }

  function ankleGoal(leg, progress) {
    const { foot, support, offset, standRotation, goal } = leg;
    foot.getWorldPosition(ankle);
    foot.getWorldQuaternion(worldRotation);
    footRotation.copy(bodyRotation).multiply(standRotation);
    footRotation.slerp(worldRotation, (1 - progress) ** 2);
    support.localToWorld(sole.copy(offset));
    sole.sub(ankle).applyQuaternion(correction.copy(worldRotation).invert()).applyQuaternion(footRotation);
    return target.copy(goal).sub(sole);
  }

  function plant(leg, progress) {
    const { upper, lower, foot, pole } = leg;
    upper.getWorldPosition(hip);
    lower.getWorldPosition(knee);
    ankleGoal(leg, progress);
    const thigh = hip.distanceTo(knee), shin = knee.distanceTo(ankle);
    reach.subVectors(target, hip);
    const length = reach.length();
    if (length < .00001) return;
    reach.divideScalar(length);

    // Favor the rigged bend during the transition, then use one stable pole for the seated leg.
    bend.subVectors(knee, hip).normalize();
    from.copy(pole).applyQuaternion(bodyRotation).normalize();
    bend.lerp(from, MathUtils.smoothstep(progress, 0, .38));
    bend.addScaledVector(reach, -bend.dot(reach)).normalize();

    const distance = MathUtils.clamp(length, Math.abs(thigh - shin) + .00001, thigh + shin - .00001);
    const along = (thigh * thigh + distance * distance - shin * shin) / (2 * distance);
    const side = Math.sqrt(Math.max(0, thigh * thigh - along * along));
    kneeTarget.copy(hip).addScaledVector(reach, along).addScaledVector(bend, side);
    target.copy(hip).addScaledVector(reach, distance);
    aim(upper, hip, knee, kneeTarget);
    lower.getWorldPosition(knee);
    foot.getWorldPosition(ankle);
    aim(lower, knee, ankle, target);
    foot.parent.getWorldQuaternion(parentRotation).invert();
    foot.quaternion.copy(parentRotation.multiply(footRotation));
  }

  return progress => {
    pose ??= bind();
    if (!pose) return;
    const { pelvis, tail, head, legs } = pose;
    fox.getWorldQuaternion(bodyRotation);
    for (const leg of legs) {
      leg.support.localToWorld(leg.start.copy(leg.offset));
      fox.localToWorld(leg.goal.copy(leg.stance));
      leg.goal.lerp(leg.start, (1 - progress) ** 2);
      leg.goal.y = MathUtils.lerp(leg.start.y, ground(leg.goal.x, leg.goal.z) + .002,
        MathUtils.smoothstep(progress, 0, .35));
    }

    pelvis.position.y = pose.pelvisY - progress * .19;
    pelvis.quaternion.copy(pose.pelvisRotation).premultiply(twist.setFromAxisAngle(right, -.50 * progress));
    head.quaternion.copy(pose.headRotation).premultiply(twist.setFromAxisAngle(right, .32 * progress));
    tail.position.y = pose.tailY - progress * .18;
    fox.updateMatrixWorld(true);

    // The normal gait still updates the rig between frames. Lock the seated haunch height
    // to the support surface so the heel solve does not inherit the gait's cushioning.
    pelvis.getWorldPosition(hip);
    const seatedY = ground(hip.x, hip.z) + .124;
    const settle = MathUtils.smoothstep(progress, .35, 1);
    const verticalScale = pelvis.parent.matrixWorld.elements[5];
    pelvis.position.y += (seatedY - hip.y) * settle / verticalScale;
    fox.updateMatrixWorld(true);

    let drop = 0;
    for (const leg of legs) {
      leg.upper.getWorldPosition(hip);
      leg.lower.getWorldPosition(knee);
      ankleGoal(leg, progress);
      const length = hip.distanceTo(knee) + knee.distanceTo(ankle) - .001;
      const span = (hip.x - target.x) ** 2 + (hip.z - target.z) ** 2;
      const allowedY = Math.sqrt(Math.max(0, length * length - span));
      drop = Math.max(drop, hip.y - target.y - allowedY);
    }
    pelvis.position.y -= drop;
    fox.updateMatrixWorld(true);
    for (const leg of legs) plant(leg, progress);
  };
}
