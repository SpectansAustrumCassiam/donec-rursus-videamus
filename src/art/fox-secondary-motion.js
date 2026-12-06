import { MathUtils, Quaternion, Vector3 } from 'three';
import { FOX_WALK } from './fox-walk-profile.js';

const fullTurn = 2 * Math.PI;
const dampingRatio = .72;
const tailHardness = .85;
const tailSway = MathUtils.degToRad(6);
const stageDelays = [0, .090, .5 / FOX_WALK.f];
const tailNames = ['bone_24', 'tripoTail_0', 'tripoTail_1', 'tripoTail_2', 'tripoTail_3'];
const restingTail = [-24, -32, -38, -41, -43, -43, -42, -40, -37, -33];
const walkingTail = [-14, -20, -24, -27, -28, -28, -27, -25, -22, -19];
const windDirection = new Vector3(.65, 0, -.76).normalize();
const up = new Vector3(0, 1, 0);
const side = new Vector3(1, 0, 0);
const forward = new Vector3(0, 0, 1);

function tailPitch(profile, position) {
  const segment = position * (profile.length - 1);
  const start = Math.floor(segment);
  return MathUtils.degToRad(MathUtils.lerp(profile[start], profile[Math.min(start + 1, profile.length - 1)], segment - start));
}

function tailTipLink(mesh, model, tipBone, precedingBone) {
  // Measure the terminal link in the export's own bind space. The final
  // weighted bone is in the tuft, so the visible tip defines its endpoint.
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const tipIndex = mesh.skeleton.bones.indexOf(tipBone);
  const precedingIndex = mesh.skeleton.bones.indexOf(precedingBone);
  const intoModel = model.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const point = new Vector3();
  const candidates = [];
  let farthest = Infinity;
  for (let i = 0; i < skinIndex.count; i++) {
    let tailWeight = 0;
    for (let component = 0; component < 4; component++) {
      const bone = skinIndex.getComponent(i, component);
      if (bone === tipIndex || bone === precedingIndex) tailWeight += skinWeight.getComponent(i, component);
    }
    if (tailWeight < .80) continue;
    mesh.getVertexPosition(i, point).applyMatrix4(intoModel);
    farthest = Math.min(farthest, point.z);
    candidates.push(point.clone());
  }
  const tip = new Vector3();
  let count = 0;
  for (const sample of candidates) {
    if (sample.z > farthest + .018) continue;
    tip.add(sample);
    count++;
  }
  if (!count) throw new Error('Fox tail tip is missing skin weights.');
  return tipBone.worldToLocal(model.localToWorld(tip.divideScalar(count)));
}

function tailUnderside(mesh, model, bones) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const ids = new Set(bones.map(bone => mesh.skeleton.bones.indexOf(bone)));
  const intoModel = model.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const rootZ = model.worldToLocal(bones[0].getWorldPosition(new Vector3())).z;
  const samples = new Map();
  const point = new Vector3();
  for (let index = 0; index < skinIndex.count; index++) {
    let weight = 0;
    for (let part = 0; part < 4; part++) {
      if (ids.has(skinIndex.getComponent(index, part))) weight += skinWeight.getComponent(index, part);
    }
    if (weight < .85) continue;
    mesh.getVertexPosition(index, point).applyMatrix4(intoModel);
    if (point.z >= rootZ - .025) continue;
    const cell = `${Math.floor(point.x / .026)},${Math.floor(point.z / .026)}`;
    const old = samples.get(cell);
    if (!old || point.y < old.height) samples.set(cell, { index, height: point.y, point: new Vector3() });
  }
  return [...samples.values()];
}

function muzzleAxis(mesh, model, head) {
  // The final head bone ends before the muzzle. Measure the mouth line
  // from the visible nose tip and the bottom edge of the jaw in bind pose.
  const intoModel = model.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const intoHead = head.matrixWorld.clone().invert().multiply(model.matrixWorld);
  const position = new Vector3();
  const headPoints = [];
  let nose = -Infinity;
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, position).applyMatrix4(intoModel);
    if (position.z < .39) continue;
    nose = Math.max(nose, position.z);
    headPoints.push(position.clone());
  }
  const nosePoints = headPoints.filter(point => point.z > nose - .009);
  const lips = headPoints.filter(point => point.z > nose - .065 && point.z < nose - .049)
    .sort((a, b) => a.y - b.y);
  if (!nosePoints.length || !lips.length) return forward.clone().transformDirection(intoHead);
  const center = points => points.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(points.length);
  return center(nosePoints).sub(center(lips.slice(0, Math.max(1, Math.ceil(lips.length * .18)))))
    .transformDirection(intoHead);
}

function coatWind(mesh) {
  if (!mesh?.material?.isMeshStandardMaterial) return null;
  const wind = { value: new Vector3() };
  const clock = { value: 0 };
  const breath = { value: 0 };
  const material = mesh.material;
  const onBeforeCompile = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    onBeforeCompile.call(this, shader, renderer);
    shader.uniforms.foxCoatWind = wind;
    shader.uniforms.foxCoatClock = clock;
    shader.uniforms.foxChestBreath = breath;
    shader.vertexShader = [
      'uniform vec3 foxCoatWind;',
      'uniform float foxCoatClock;',
      'uniform float foxChestBreath;',
      shader.vertexShader,
    ].join('\n');
    // The GLB bakes the fur into its surface. Feather the runtime motion
    // from the torso and tail attachment out to the ends of the fur.
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      float furBaseMask = smoothstep(0.11, 0.28, position.y);
      float furTailMask = smoothstep(0.10, 0.49, -position.x);
      float furEarMask = smoothstep(0.47, 0.56, position.y);
      float furTipWeight = max(0.34 * furBaseMask, max(furTailMask, 0.45 * furEarMask));
      float furWave = sin(dot(position, vec3(58.0, 73.0, 49.0)) - foxCoatClock * 4.6);
      objectNormal = normalize(objectNormal + foxCoatWind * furTipWeight * furWave * 0.14);
    `).replace('#include <begin_vertex>', `#include <begin_vertex>
      float thorax = smoothstep(0.085, 0.18, position.x) * (1.0 - smoothstep(0.245, 0.34, position.x));
      thorax *= smoothstep(0.15, 0.28, position.y) * (1.0 - smoothstep(0.40, 0.54, position.y));
      transformed.z *= 1.0 + 0.04 * thorax * foxChestBreath;
    `).replace('#include <skinning_vertex>', `#include <skinning_vertex>
      transformed += foxCoatWind * furTipWeight * (0.6 + 0.4 * furWave) * 0.007;
    `);
  };
  material.needsUpdate = true;
  return { wind, clock, breath };
}

export function createFoxSecondaryMotion(actor, model, ground) {
  const chest = model.getObjectByName('tripoSpine_1');
  const head = model.getObjectByName('tripoHead_0');
  const mesh = model.getObjectByProperty('isSkinnedMesh', true);
  const tailBones = tailNames.map(name => model.getObjectByName(name));
  const earBones = ['bone_6', 'bone_7'].map(name => model.getObjectByName(name));
  if (!mesh || !chest || !head || [...tailBones, ...earBones].some(bone => !bone)) return null;

  actor.updateWorldMatrix(true, true);
  const chestBind = chest.position.clone();
  const headBindPosition = head.position.clone();
  const headBind = head.quaternion.clone();
  const mouthDirection = muzzleAxis(mesh, model, head);
  const last = tailBones.length - 1;
  const tipLink = tailTipLink(mesh, model, tailBones[last], tailBones[last - 1]);
  const tailSamples = tailUnderside(mesh, model, tailBones);
  const tail = tailBones.map((bone, i) => {
    const bind = bone.quaternion.clone();
    const link = tailBones[i + 1]?.position.clone() ?? tipLink;
    return {
      bone, bind,
      length: link.length(),
      axis: link.normalize().applyQuaternion(bind),
      current: new Vector3(), previous: new Vector3(), next: new Vector3(),
      position: i / last,
      pitch: (i + .5) / tailBones.length,
    };
  });
  const ears = earBones.map((bone, i) => ({
    bone, bind: bone.quaternion.clone(),
    pitch: 0, pitchVelocity: 0, roll: 0, rollVelocity: 0,
    twitchAt: -1, nextTwitch: 2 + i * 1.8 + Math.random() * 2, twitchSize: 0,
  }));
  const coat = coatWind(mesh);
  const modelFrame = new Quaternion(), inverseModelFrame = new Quaternion();
  const parentFrame = new Quaternion(), localFrame = new Quaternion(), rotation = new Quaternion();
  const wind = new Vector3(), target = new Vector3(), direction = new Vector3();
  const anchor = new Vector3(), tip = new Vector3(), displacement = new Vector3(), axis = new Vector3();
  const history = [];
  const stages = stageDelays.map(() => new Vector3());
  const signal = new Vector3();
  const frame = { delta: 0, gust: 0, seat: 0 };

  let time = 0;
  let windTime = 0;
  let windPeriod = 5.4;
  let windCycle = 0;
  let previousDelta = 0;
  let stopTime = 1;
  let wasMoving = false;
  let easedWalk = 0;
  let headWalk = 0;
  let tailLift = 0;

  function inParentFrame(bone) {
    bone.parent.getWorldQuaternion(parentFrame);
    return localFrame.copy(parentFrame).invert().multiply(modelFrame);
  }

  function lift(bone, bind, distance) {
    bone.parent.getWorldQuaternion(parentFrame).invert();
    bone.position.copy(bind).add(displacement.copy(up).applyQuaternion(parentFrame).multiplyScalar(distance));
  }

  function clearGround(joint, seat) {
    joint.bone.getWorldPosition(anchor);
    direction.copy(joint.current).applyQuaternion(modelFrame);
    tip.copy(anchor).addScaledVector(direction, joint.length);
    const margin = joint.position === 1 ? .019 + .033 * seat : .052 + .023 * seat;
    const floor = ground(tip.x, tip.z) + margin;
    if (tip.y >= floor) return;

    const vertical = MathUtils.clamp((floor - anchor.y) / joint.length, -.98, .98);
    direction.y = 0;
    direction.normalize().multiplyScalar(Math.sqrt(1 - vertical * vertical));
    direction.y = vertical;
    joint.current.copy(direction.applyQuaternion(inverseModelFrame));
    joint.previous.copy(joint.current);
  }

  function sampleTailDrive(delay, out) {
    const sampleTime = time - delay;
    for (let i = history.length - 1; i > 0; i--) {
      const [hi, lo] = [history[i], history[i - 1]];
      if (sampleTime >= lo.time) {
        return out.lerpVectors(lo.motion, hi.motion, Math.min(1, (sampleTime - lo.time) / (hi.time - lo.time)));
      }
    }
    return out.copy(history[0].motion);
  }

  function keepTailAboveGround() {
    // The spring tracks the tail centerline. Check the actual furry
    // underside and rotate the chain together without changing its bend.
    const root = tail[0].bone;
    root.getWorldPosition(anchor);
    axis.copy(side).applyQuaternion(modelFrame);
    for (const sample of tailSamples) {
      mesh.getVertexPosition(sample.index, sample.point).applyMatrix4(mesh.matrixWorld).sub(anchor);
    }
    const clearsSurface = angle => {
      rotation.setFromAxisAngle(axis, angle);
      return tailSamples.every(sample => {
        tip.copy(sample.point).applyQuaternion(rotation).add(anchor);
        return tip.y >= ground(tip.x, tip.z) + .006;
      });
    };
    tailLift *= Math.exp(-12 * frame.delta);
    if (!clearsSurface(tailLift)) {
      let low = tailLift;
      let high = .43;
      for (let i = 0; i < 7; i++) {
        const middle = (low + high) * .5;
        if (clearsSurface(middle)) high = middle;
        else low = middle;
      }
      tailLift = high;
    }
    axis.copy(side).applyQuaternion(inParentFrame(root));
    root.quaternion.premultiply(rotation.setFromAxisAngle(axis, tailLift));
    root.updateWorldMatrix(false, true);
  }

  function moveTail() {
    const { delta, gust, seat } = frame;
    // https://github.com/pixiv/three-vrm/blob/dev/packages/three-vrm-springbone/src/VRMSpringBoneJoint.ts
    // Adapted from VRMSpringBoneJoint (MIT). Advance the virtual tip
    // with damped Verlet inertia, restore link length, then aim the joint
    // parent-first so each subsequent anchor follows the previous link.
    const steps = Math.max(1, Math.ceil(delta * 150));
    const step = delta / steps;
    for (const joint of tail) {
      const { bone, bind, position, pitch, current, previous, next } = joint;
      const control = position * (stages.length - 1);
      const a = Math.floor(control), b = Math.min(a + 1, stages.length - 1);
      signal.lerpVectors(stages[a], stages[b], control - a);
      const sideways = -.25 * wind.x * gust * MathUtils.lerp(.20, 1, position);
      const yaw = sideways + signal.x * MathUtils.lerp(.40, 1, position);
      const tilt = MathUtils.lerp(tailPitch(restingTail, pitch), tailPitch(walkingTail, pitch), signal.z);
      const elevation = tilt + .055 * wind.z * gust + signal.y * (.55 + .45 * position) + .20 * seat * position;
      target.set(0, Math.sin(elevation), -Math.cos(elevation)).applyAxisAngle(up, yaw);
      if (!previousDelta) {
        current.copy(target);
        previous.copy(target);
      }
      if (step > 0) {
        const omega = MathUtils.lerp(15, 9, position);
        const drag = Math.exp(-2 * dampingRatio * omega * step);
        const stiffness = tailHardness * (omega * step) ** 2;
        const ratio = previousDelta > 0 ? step / previousDelta : 1;
        for (let j = 0; j < steps; j++) {
          displacement.subVectors(current, previous).multiplyScalar(drag * (j === 0 ? ratio : 1));
          next.copy(current).add(displacement).addScaledVector(displacement.subVectors(target, current), stiffness).normalize();
          previous.copy(current);
          current.copy(next);
        }
      }

      clearGround(joint, seat);
      direction.copy(current).applyQuaternion(inParentFrame(bone));
      bone.quaternion.copy(rotation.setFromUnitVectors(joint.axis, direction)).multiply(bind);
      bone.updateWorldMatrix(false, false);
    }
    keepTailAboveGround();
    if (step > 0) previousDelta = step;
  }

  function moveEars(delta, gust, speed) {
    const steps = Math.max(1, Math.ceil(delta * 150));
    const step = delta / steps;
    const omega = 24;
    const fold = MathUtils.smoothstep(speed, .59, .67);
    for (const [i, ear] of ears.entries()) {
      if (time >= ear.nextTwitch) {
        ear.twitchAt = time;
        ear.nextTwitch = time + 4.6 + 5.3 * Math.random();
        ear.twitchSize = .13 + .12 * Math.random();
      }
      const twitchAge = (time - ear.twitchAt) / .17;
      const twitch = ear.twitchSize * Math.sin(Math.PI * Math.min(1, twitchAge));
      const pitchTarget = -.23 * fold - .044 * wind.z * gust + (i === 0 ? -.75 : .75) * twitch;
      const rollTarget = -.13 * wind.x * gust + (i === 0 ? 1 : -1) * twitch;
      for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
        ear.pitchVelocity += step * (omega ** 2 * (pitchTarget - ear.pitch) - 2 * dampingRatio * omega * ear.pitchVelocity);
        ear.rollVelocity += step * (omega ** 2 * (rollTarget - ear.roll) - 2 * dampingRatio * omega * ear.rollVelocity);
        ear.pitch += ear.pitchVelocity * step;
        ear.roll += ear.rollVelocity * step;
      }
      const earFrame = inParentFrame(ear.bone);
      ear.bone.quaternion.copy(rotation.setFromAxisAngle(axis.copy(side).applyQuaternion(earFrame), ear.pitch))
        .multiply(rotation.setFromAxisAngle(axis.copy(forward).applyQuaternion(earFrame), ear.roll)).multiply(ear.bind);
    }
  }

  return {
    update({ delta, speed, phase = 0, strideFrequency = 1.1, walkBlend, bodyBob = 0, sit = 0 }) {
      delta = MathUtils.clamp(delta, 0, .05);
      time += delta;
      windTime += delta;
      if (windTime >= windPeriod) {
        windTime -= windPeriod;
        windPeriod = 5.5 + 1.5 * Math.sin(++windCycle * 2.4);
      }
      const gust = .30 + .70 * Math.sin(Math.PI * windTime / windPeriod) ** 2;
      model.getWorldQuaternion(modelFrame);
      inverseModelFrame.copy(modelFrame).invert();
      wind.copy(windDirection).applyQuaternion(inverseModelFrame);

      const active = speed > .025;
      if (wasMoving && !active) stopTime = 0;
      wasMoving = active;
      stopTime = Math.min(1, stopTime + delta);
      const stop = .19 * Math.sin(stopTime * 8.8) * Math.exp(-4.2 * stopTime) * (1 - stopTime);
      easedWalk = MathUtils.damp(easedWalk, active ? 1 : 0, 8, delta);
      const moving = walkBlend ?? easedWalk;
      const tailDrive = new Vector3(tailSway * moving * Math.sin(phase * fullTurn) + stop,
        .026 * moving * Math.sin(phase * fullTurn * 2), moving);
      if (history.at(-1)?.time === time) history.at(-1).motion.copy(tailDrive);
      else history.push({ time, motion: tailDrive });
      while (history.length > 2 && history[1].time < time - stageDelays.at(-1)) history.shift();
      for (const [i, delay] of stageDelays.entries()) sampleTailDrive(delay, stages[i]);
      frame.delta = delta;
      frame.gust = gust;
      frame.seat = sit;

      const breathPhase = time * .35 % 1;
      const breathe = (breathPhase < .36
        ? MathUtils.smoothstep(breathPhase, 0, .36)
        : 1 - MathUtils.smoothstep(breathPhase, .36, 1)) * (1 - moving);
      lift(chest, chestBind, .012 * breathe);
      chest.updateWorldMatrix(false, false);

      headWalk = MathUtils.damp(headWalk, moving, active ? 16 : 4.4, delta);
      const delayed = phase - strideFrequency * (2 / 60);
      const followThrough = active ? 0 : .16 * Math.sin(Math.PI * stopTime * .5);
      const pose = (delayed + followThrough) * fullTurn;
      const nod = .004 * headWalk * Math.sin(pose * 2);
      lift(head, headBindPosition, nod - bodyBob);
      const look = (1 - headWalk) * (.047 * Math.sin(.84 * time) + .039 * Math.sin(.33 * time))
        + .025 * headWalk * Math.sin(pose);
      const pitch = -.028 * headWalk * Math.sin(pose * 2);
      const headFrame = inParentFrame(head);
      head.quaternion.copy(rotation.setFromAxisAngle(axis.copy(up).applyQuaternion(headFrame), look))
        .multiply(rotation.setFromAxisAngle(axis.copy(side).applyQuaternion(headFrame), pitch)).multiply(headBind);
      head.parent.getWorldQuaternion(parentFrame);
      direction.copy(mouthDirection).applyQuaternion(head.quaternion).applyQuaternion(parentFrame);
      const muzzlePitch = Math.asin(MathUtils.clamp(direction.y, -1, 1));
      const level = -.038 + .014 * headWalk * Math.sin(pose * 2);
      axis.crossVectors(up, direction).normalize().applyQuaternion(parentFrame.invert());
      head.quaternion.premultiply(rotation.setFromAxisAngle(axis, muzzlePitch - level));
      head.updateWorldMatrix(false, true);
      moveEars(delta, gust, speed);

      if (coat) {
        mesh.getWorldQuaternion(parentFrame).invert();
        coat.wind.value.copy(windDirection).applyQuaternion(parentFrame).multiplyScalar(gust);
        coat.clock.value = time;
        coat.breath.value = breathe;
      }
    },
    afterFeet() {
      if (history.length) moveTail();
    },
  };
}
