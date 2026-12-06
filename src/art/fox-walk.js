import { MathUtils, Quaternion, Vector3 } from 'three';
import { bindFoxPaws, foxPawReach, poseFoxPaw } from './fox-rig-legs.js';
import { foxArcOffset } from './fox-steering.js';
import { FOX_FOOT_CURL, FOX_WALK, FOX_WALK_SPEED } from './fox-walk-profile.js';

const { f, D, off, liftF, liftH, heel, bobF, bobH, lat } = FOX_WALK;
const TAU = 2 * Math.PI;
const startPhase = .78;
const stanceSeconds = D / f;
const floorGap = .0008;
const up = new Vector3(0, 1, 0);
const right = new Vector3(1, 0, 0);

const wrap01 = n => n - Math.floor(n);
const smooth = (start, end, value) => MathUtils.smoothstep(value, start, end);
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Slow-walk specialization of contactPoint and foot angles in
// threejs-procedural-animals/src/core/motion/quadruped.js (MIT).
function swingProfile(w, front, startPitch) {
  const s = smooth(0, 1, w * 1.05 - .02);
  const wp = 1 - Math.pow(1 - w, 1 / (front ? .8 : .85));
  const bump = Math.pow(Math.sin(Math.PI * wp), 1.1);
  const curl = FOX_FOOT_CURL[front ? 'front' : 'hind'] * .5 * Math.sin(Math.PI * w)
    * smooth(.05, .3, w) * (1 - smooth(.75, 1, w));
  const pitch = startPitch * (1 - smooth(0, .45, w)) - MathUtils.degToRad(curl);
  return { s, bump, pitch };
}

function supportLoad(phase, first, second) {
  const load = index => {
    const p = wrap01(phase - off[index]);
    return p < D ? Math.sin(Math.PI * p / D) : 0;
  };
  return Math.max(load(first), load(second));
}

function supportInterval(reaches, drop, low, high) {
  for (const { along, height, availableSq } of reaches) {
    const h = Math.max(0, height - drop);
    const remaining = availableSq - h * h;
    if (remaining < 0) return null;
    const radius = Math.sqrt(remaining);
    low = Math.max(low, along - radius);
    high = Math.min(high, along + radius);
    if (low > high) return null;
  }
  return [low, high];
}

export function createFoxWalk(actor, model, ground) {
  const pelvis = model.getObjectByName('tripoRoot');
  const spine = model.getObjectByName('tripoSpine_0');
  const chest = model.getObjectByName('tripoSpine_1');
  const paws = bindFoxPaws(actor, model);
  if (!pelvis || !spine || !chest || !paws) return null;

  const bind = [pelvis, spine, chest].map(bone => ({
    bone, position: bone.position.clone(), quaternion: bone.quaternion.clone(),
  }));
  const pelvisOrigin = actor.worldToLocal(pelvis.getWorldPosition(new Vector3()));
  const hips = new Vector3(0, .365, .029);
  const previousPosition = actor.getWorldPosition(new Vector3());
  const position = previousPosition.clone();
  const forward = new Vector3();
  const displacement = new Vector3();
  const aim = new Vector3();
  const heading = new Quaternion();
  const localFrame = new Quaternion();
  const rotation = new Quaternion();
  const turn = new Quaternion();
  const motion = { phase: startPhase, strideFrequency: f, bodyBob: 0, walkBlend: 0 };
  let dt = 0, pace = 0, landingSpeed = 0, yaw = actor.rotation.y, yawRate = 0;
  let clock = startPhase, walking = false, seat = 0, wasSeated = false, initialized = false, settlingHeight = false;
  let groundPitch = 0, groundLevel = 0, walkHeight = 0, backLoad = 0, frontLoad = 0;
  let reachDrop = 0, reachShift = 0;

  function aimBone(bone, pitch, sway) {
    bone.parent.getWorldQuaternion(localFrame).invert().multiply(heading);
    rotation.setFromAxisAngle(up, sway).multiply(turn.setFromAxisAngle(right, pitch));
    bone.quaternion.premultiply(turn.copy(localFrame).multiply(rotation).multiply(localFrame.invert())).normalize();
  }

  function groundTarget(out) {
    out.y = ground(out.x, out.z) + floorGap;
    return out;
  }

  function restTarget(paw, out, seated = false) {
    const x = seated ? paw.x : paw.idleX;
    const z = seated ? paw.z - (paw.front ? .086 : .049) : paw.idleZ;
    return groundTarget(out.set(x, 0, z).applyQuaternion(heading).add(position));
  }

  function planLanding(paw, phaseRemaining) {
    // neutralContact: center the step on the next stance, including the arc
    // the player will travel before touchdown. The GLB faces local -Z.
    const remaining = phaseRemaining / f;
    const duration = remaining + stanceSeconds * .5;
    const preturn = MathUtils.clamp(yawRate * duration, -.6, .6);
    const arrivalYaw = yaw + preturn;
    const distance = pace * remaining + landingSpeed * stanceSeconds * .5;
    const cosine = Math.cos(arrivalYaw), sine = Math.sin(arrivalYaw);
    const localX = paw.x * FOX_WALK.width;
    foxArcOffset(paw.end, yaw, arrivalYaw, distance).add(position);
    paw.end.x += cosine * localX + sine * paw.z;
    paw.end.z += cosine * paw.z - sine * localX;
    groundTarget(paw.end);
    return yaw + MathUtils.clamp(yawRate * duration, -.4, .4);
  }

  function startSwing(paw, cycle, phase) {
    paw.start.copy(paw.goal);
    paw.startYaw = paw.goalYaw;
    paw.startPitch = paw.goalPitch;
    paw.step = { mode: 'walk', cycle, phase };
  }

  function land(paw, landingYaw, onPawContact) {
    const fromSwing = paw.step?.mode === 'walk';
    paw.plant.copy(paw.end);
    paw.goal.copy(paw.plant);
    paw.goalYaw = paw.holdYaw = landingYaw;
    paw.goalPitch = 0;
    paw.gaitPlanted = fromSwing;
    paw.step = null;
    if (fromSwing) {
      const { x, y, z } = paw.plant;
      onPawContact?.({ x, y, z, heading: landingYaw, paw: paw.name });
    }
  }

  function stepPaw(paw, onPawContact) {
    const local = clock - off[paw.index];
    const cycle = Math.floor(local);
    const phase = wrap01(local);
    const joining = !paw.gaitPlanted && phase > .20 &&
      paw.plant.distanceToSquared(restTarget(paw, aim)) > .125 ** 2;
    if (paw.step?.mode === 'stand' || !paw.step && (phase >= D || joining)) {
      startSwing(paw, cycle, paw.gaitPlanted && phase >= D ? D : phase);
    }
    if (paw.step) {
      // A render frame can straddle touchdown. Keep the signed fraction so
      // the new plant lands at the scheduled time instead of one frame ahead.
      const remaining = paw.step.cycle + 1 - local;
      const angle = planLanding(paw, remaining);
      if (remaining <= 0) {
        land(paw, angle, onPawContact);
        return;
      }
      const w = 1 - remaining / (1 - paw.step.phase);
      const { s, bump, pitch } = swingProfile(w, paw.front, paw.startPitch);
      paw.goal.lerpVectors(paw.start, paw.end, s);
      const terrain = ground(paw.goal.x, paw.goal.z) + floorGap;
      // The project keeps lift-off in world space so a locked toe and a
      // travelling body share exactly the same swing start point.
      paw.goal.y = Math.max(terrain, MathUtils.lerp(paw.start.y, terrain, smooth(0, .6, w))) +
        (paw.front ? liftF : liftH) * bump;
      paw.goalYaw = paw.startYaw + angleDiff(paw.startYaw, angle) * smooth(0, .5, w);
      paw.goalPitch = pitch;
      return;
    }
    paw.goal.copy(paw.plant);
    paw.goalYaw = paw.holdYaw;
    const u = Math.min(1, phase / D);
    paw.goalPitch = -MathUtils.degToRad(heel) * smooth(.55, 1, u);
  }

  function settlePaw(paw, takeStep) {
    restTarget(paw, paw.end);
    if (paw.step?.mode === 'walk' || takeStep && !paw.step &&
        (paw.goal.distanceToSquared(paw.end) > .000036 || Math.abs(angleDiff(paw.holdYaw, yaw)) > .13)) {
      paw.start.copy(paw.goal);
      paw.startYaw = paw.goalYaw;
      paw.startPitch = paw.goalPitch;
      paw.step = { mode: 'stand', age: 0 };
    }
    if (paw.step) {
      paw.step.age += dt;
      const u = Math.min(paw.step.age / .20, 1);
      const s = smooth(0, 1, u);
      paw.goal.lerpVectors(paw.start, paw.end, s);
      paw.goal.y = Math.max(paw.goal.y, ground(paw.goal.x, paw.goal.z) + floorGap) + .012 * Math.sin(Math.PI * u) ** 2;
      paw.goalYaw = paw.startYaw + angleDiff(paw.startYaw, yaw) * s;
      paw.goalPitch = MathUtils.lerp(paw.startPitch, 0, s);
      if (u === 1) land(paw, yaw);
      return true;
    }
    paw.goalPitch = MathUtils.damp(paw.goalPitch, 0, 25, dt);
    return false;
  }

  function poseBody({ delta, speed, seat: seatProgress = 0 }) {
    dt = MathUtils.clamp(delta, 0, .06);
    actor.getWorldPosition(position);
    actor.getWorldQuaternion(heading);
    forward.set(0, 0, -1).applyQuaternion(heading).setY(0).normalize();
    const face = Math.atan2(-forward.x, -forward.z);
    yawRate = MathUtils.damp(yawRate, dt && initialized ? angleDiff(yaw, face) / dt : 0, 14, dt);
    yaw = face;
    if (displacement.subVectors(position, previousPosition).lengthSq() > .64) initialized = false;
    previousPosition.copy(position);

    pace = MathUtils.clamp(speed, 0, FOX_WALK_SPEED);
    landingSpeed = Math.max(pace, MathUtils.damp(landingSpeed, pace, 5, dt));
    seat = MathUtils.clamp(seatProgress, 0, 1);
    const moving = pace > .024 && seat === 0;
    if (moving && !walking) {
      clock = startPhase;
      for (const paw of paws) paw.gaitPlanted = false;
    }
    walking = moving;
    // Match the reference's phase clock. The landing lead shortens strides
    // during starts and braking while the adult walk runs at its fixed rate.
    if (walking) clock += dt * f;
    motion.phase = wrap01(clock);
    motion.walkBlend = MathUtils.damp(motion.walkBlend, Number(walking), 13, dt);
    const { phase, walkBlend } = motion;
    frontLoad = MathUtils.damp(frontLoad, supportLoad(phase, 0, 1), 28, dt);
    backLoad = MathUtils.damp(backLoad, supportLoad(phase, 2, 3), 28, dt);
    const frontBob = bobF * (.3 - frontLoad) * walkBlend;
    const backBob = bobH * (.3 - backLoad) * walkBlend;
    motion.bodyBob = backBob;

    for (const { bone, position, quaternion } of bind) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
    }
    const front = restTarget(paws[1], aim).y - floorGap;
    const back = restTarget(paws[0], aim).y - floorGap;
    groundPitch = MathUtils.damp(groundPitch, MathUtils.clamp(Math.atan2(front - back, .338), -.17, .17), 12, dt);
    groundLevel = MathUtils.damp(groundLevel, MathUtils.clamp((front + back) / 2 - position.y, -.07, .08), 12, dt);
    const pitch = groundPitch + Math.atan2(frontBob - backBob, .338) + .63 * seat;
    aim.copy(pelvisOrigin).sub(hips).applyAxisAngle(right, pitch).add(hips);
    settlingHeight = seat === 0 && !walking && initialized && paws.some(paw =>
      paw.step || paw.plant.distanceToSquared(restTarget(paw, displacement)) > .075 ** 2);
    // This rig's reach determines the uniform walking height. The reference
    // bob is added to that height, kept independent from the foot phase.
    const strideAngle = 2 * phase * TAU;
    const reachOffset = .00549 + .02836 * Math.cos(strideAngle) - .0057 * Math.sin(strideAngle);
    aim.z += reachOffset * walkBlend * smooth(.30, FOX_WALK_SPEED, landingSpeed);
    const travelHeight = .025 + .073 * smooth(.35, FOX_WALK_SPEED, landingSpeed);
    if (!settlingHeight) walkHeight = MathUtils.damp(walkHeight, travelHeight * walkBlend, 15, dt);
    aim.y += groundLevel + backBob - walkHeight - .199 * seat;
    pelvis.position.copy(pelvis.parent.worldToLocal(actor.localToWorld(aim)));
    const sway = lat * Math.sin(phase * TAU) * walkBlend;
    aimBone(pelvis, pitch, -sway * .28);
    aimBone(spine, -.05 * (1 - walkBlend) * (1 - seat), sway);
    aimBone(chest, 0, -sway * .18);
    return motion;
  }

  function fitNativeReach() {
    const reaches = paws.map(paw => foxPawReach(paw, forward));
    const shift = .10 * (settlingHeight ? 1 : motion.walkBlend);
    const step = Math.min(.58, .75 * pace + .06) * dt;
    const before = MathUtils.clamp(reachShift, -shift, shift);
    const low = Math.max(-shift, before - step), high = Math.min(shift, before + step);
    if (supportInterval(reaches, 0, low, high)) {
      reachDrop = MathUtils.damp(reachDrop, 0, 12, dt);
    } else {
      let min = 0, max = .10;
      for (let i = 0; i < 10; i++) {
        const middle = (min + max) / 2;
        if (supportInterval(reaches, middle, low, high)) max = middle;
        else min = middle;
      }
      reachDrop = Math.max(max, MathUtils.damp(reachDrop, max, 12, dt));
    }
    const interval = supportInterval(reaches, reachDrop, low, high);
    const relaxed = MathUtils.damp(reachShift, 0, 15, dt);
    reachShift = interval ? MathUtils.clamp(relaxed, ...interval) : MathUtils.clamp(relaxed, low, high);
    pelvis.getWorldPosition(aim).addScaledVector(forward, reachShift).y -= reachDrop;
    pelvis.position.copy(pelvis.parent.worldToLocal(aim));
  }

  function poseFeet({ onPawContact } = {}) {
    if (!initialized) {
      for (const paw of paws) {
        restTarget(paw, paw.end);
        land(paw, yaw);
      }
      reachDrop = reachShift = 0;
      initialized = true;
    }
    if (seat > 0 && !wasSeated) for (const paw of paws) paw.seatStart.copy(paw.goal);
    wasSeated = seat > 0;
    let settling = paws.some(paw => paw.step?.mode === 'stand');
    for (const paw of paws) {
      if (wasSeated) {
        restTarget(paw, paw.end, true);
        paw.goal.lerpVectors(paw.seatStart, paw.end, seat);
        paw.goal.y = Math.max(paw.goal.y, ground(paw.goal.x, paw.goal.z) + floorGap)
          + Math.sin(Math.PI * seat) ** 2 * (paw.front ? .009 : .012);
        paw.goalYaw = yaw;
        paw.goalPitch = 0;
      } else if (walking) {
        stepPaw(paw, onPawContact);
      } else if (settlePaw(paw, !settling)) {
        settling = true;
      }
    }
    actor.updateMatrixWorld(true);
    fitNativeReach();
    actor.updateMatrixWorld(true);
    for (const paw of paws) {
      for (const { bone, rotation } of paw.bind) bone.quaternion.copy(rotation);
      poseFoxPaw(paw, yaw, ground, seat);
    }
  }

  return { poseBody, poseFeet };
}
