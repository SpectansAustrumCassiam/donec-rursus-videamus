import * as T from 'three';
import { createQuadrupedMotion } from './procedural-animals/src/core/motion/quadruped.js';
import { writeFrame, X1 } from './procedural-animals/src/core/motion/common.js';
import { motion as foxMotion } from './procedural-animals/src/species/fox/motion.js';

export const FOX_WALK_SPEED = foxMotion.gears.walk;

// Parent-first order matching 狐狸.glb's bone hierarchy so each bone's parent
// matrixWorld is up to date before decomposing its child's local transform.
const BONE_MAP = [
  { v: 'pelvis', glb: 'tripoRoot', kind: 'Q' },
  { v: 'spine3', glb: 'tripoSpine_0', kind: 'Q' },
  { v: 'chest', glb: 'tripoSpine_1', kind: 'Q' },
  { v: 'neck1', glb: 'tripoHead_0', kind: 'F', child: 'tripoHead_1' },
  { v: 'neck2', glb: 'tripoHead_1', kind: 'F', child: 'tripoHead_2' },
  { v: 'head', glb: 'tripoHead_2', kind: 'Q' },
  { v: 'earL', glb: 'bone_6', kind: 'Q' },
  { v: 'earR', glb: 'bone_7', kind: 'Q' },

  { v: 'scapulaL', glb: 'tripo0_Left_Limb_0', kind: 'F', child: 'tripo0_Left_Limb_1' },
  { v: 'humerusL', glb: 'tripo0_Left_Limb_1', kind: 'F', child: 'tripo0_Left_Limb_2' },
  { v: 'radiusL', glb: 'tripo0_Left_Limb_2', kind: 'F', child: 'tripo0_Left_Limb_3' },
  { v: 'metacarpusL', glb: 'tripo0_Left_Limb_3', kind: 'F', child: 'tripo0_Left_Limb_4' },
  { v: 'fpawL', glb: 'tripo0_Left_Limb_4', kind: 'F', dir: [0, -0.15, 1] },

  { v: 'scapulaR', glb: 'tripoSpine_2', kind: 'F', child: 'tripo0_Right_Limb_0' },
  { v: 'humerusR', glb: 'tripo0_Right_Limb_0', kind: 'F', child: 'tripo0_Right_Limb_1' },
  { v: 'radiusR', glb: 'tripo0_Right_Limb_1', kind: 'F', child: 'tripo0_Right_Limb_2' },
  { v: 'metacarpusR', glb: 'tripo0_Right_Limb_2', kind: 'F', child: 'tripo0_Right_Limb_3' },
  { v: 'fpawR', glb: 'tripo0_Right_Limb_3', kind: 'F', dir: [0, -0.15, 1] },

  { v: 'femurR', glb: 'tripo1_Right_Limb_0', kind: 'F', child: 'tripo1_Right_Limb_1' },
  { v: 'tibiaR', glb: 'tripo1_Right_Limb_1', kind: 'F', child: 'tripo1_Right_Limb_2' },
  { v: 'metatarsusR', glb: 'tripo1_Right_Limb_2', kind: 'F', child: 'tripo1_Right_Limb_3' },
  { v: 'hpawR', glb: 'tripo1_Right_Limb_3', kind: 'F', child: 'tripo1_Right_Limb_4' },

  { v: 'femurL', glb: 'bone_29', kind: 'F', child: 'tripo1_Left_Limb_0' },
  { v: 'tibiaL', glb: 'tripo1_Left_Limb_0', kind: 'F', child: 'tripo1_Left_Limb_1' },
  { v: 'metatarsusL', glb: 'tripo1_Left_Limb_1', kind: 'F', child: 'tripo1_Left_Limb_2' },
  { v: 'hpawL', glb: 'tripo1_Left_Limb_2', kind: 'F', dir: [0, -0.15, 1] },

  { v: 'tail0', glb: 'bone_24', kind: 'F', child: 'tripoTail_0' },
  { v: 'tail1', glb: 'tripoTail_0', kind: 'F', child: 'tripoTail_1' },
  { v: 'tail2', glb: 'tripoTail_1', kind: 'F', child: 'tripoTail_2' },
  { v: 'tail3', glb: 'tripoTail_2', kind: 'F', child: 'tripoTail_3' },
  { v: 'tail4', glb: 'tripoTail_3', kind: 'F', from: 'tripoTail_2' },
];

const EXTRA_VIRTUAL_BONES = [
  { name: 'spine1', parent: 'pelvis' },
  { name: 'spine2', parent: 'spine3' },
];

const VEC = (v) => [v.x, v.y, v.z];

function measureSoleY(model) {
  const mesh = model.getObjectByProperty('isSkinnedMesh', true);
  if (!mesh) return 0;
  const invModel = model.matrixWorld.clone().invert();
  const pos = mesh.geometry.attributes.position;
  const p = new T.Vector3();
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(invModel);
    if (p.y < minY) minY = p.y;
  }
  return Number.isFinite(minY) ? minY : 0;
}

export function createFoxQuadruped(actor, model, ground, options = {}) {
  // Temporarily evaluate model in its own bind space (+Z forward, +Y up, +X left).
  const savedRotY = model.rotation.y;
  const savedPos = model.position.clone();
  const savedActorPos = actor.position.clone();
  const savedActorQuat = actor.quaternion.clone();
  actor.position.set(0, 0, 0);
  actor.quaternion.identity();
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  actor.updateMatrixWorld(true);

  const byName = new Map();
  for (const entry of BONE_MAP) {
    const bone = model.getObjectByName(entry.glb);
    if (!bone) {
      model.position.copy(savedPos);
      model.rotation.y = savedRotY;
      actor.position.copy(savedActorPos);
      actor.quaternion.copy(savedActorQuat);
      actor.updateMatrixWorld(true);
      return null;
    }
    byName.set(entry.glb, bone);
  }
  const muzzleBone = model.getObjectByName('tripoHead_3');
  const htoeRBone = model.getObjectByName('tripo1_Right_Limb_4');

  const soleY = measureSoleY(model);
  const shiftY = -soleY;
  const posOf = (name) => {
    const b = byName.get(name) || model.getObjectByName(name);
    const p = b.getWorldPosition(new T.Vector3());
    p.y += shiftY;
    return p;
  };

  // Read bind joint positions from 狐狸.glb (sole at y = 0, +Z forward, +X left).
  const spine0 = posOf('tripoSpine_0');
  const spine1 = posOf('tripoSpine_1');
  const head0 = posOf('tripoHead_0');
  const head1 = posOf('tripoHead_1');
  const head2 = posOf('tripoHead_2');
  const head3 = muzzleBone ? posOf('tripoHead_3') : head2.clone().add(new T.Vector3(0, -0.01, 0.055));
  const earL = posOf('bone_6');
  const earR = posOf('bone_7');

  // Front legs (use exact segment lengths; mirror clean standing stance symmetrically).
  const scapTopL = posOf('tripo0_Left_Limb_0');
  const shoulderL = posOf('tripo0_Left_Limb_1');
  const elbowL = posOf('tripo0_Left_Limb_2');
  const wristL = posOf('tripo0_Left_Limb_3');
  const mcpL = posOf('tripo0_Left_Limb_4');

  const scapTopR = posOf('tripoSpine_2');
  const shoulderR = posOf('tripo0_Right_Limb_0');
  const elbowR = posOf('tripo0_Right_Limb_1');
  const wristR = posOf('tripo0_Right_Limb_2');
  const mcpR = posOf('tripo0_Right_Limb_3');

  const ftoeL = new T.Vector3(mcpL.x, 0, mcpL.z + 0.026);
  const ftoeR = new T.Vector3(mcpR.x, 0, mcpR.z + 0.026);

  // Hind legs: Right hind is sculpted directly under the rump; mirror its standing
  // alignment onto Left hind while preserving Left hind's exact GLB bone lengths so
  // both hind feet stand directly under the rump with zero splay and zero stretching.
  const hipR = posOf('tripo1_Right_Limb_0');
  const kneeR = posOf('tripo1_Right_Limb_1');
  const hockR = posOf('tripo1_Right_Limb_2');
  const mtpR = posOf('tripo1_Right_Limb_3');
  const htoeR = htoeRBone ? posOf('tripo1_Right_Limb_4') : new T.Vector3(mtpR.x, 0, mtpR.z + 0.022);
  htoeR.y = 0;

  const hipL = posOf('bone_29');
  const rawKneeL = posOf('tripo1_Left_Limb_0');
  const rawHockL = posOf('tripo1_Left_Limb_1');
  const rawMtpL = posOf('tripo1_Left_Limb_2');
  const l1L = hipL.distanceTo(rawKneeL);
  const l2L = rawKneeL.distanceTo(rawHockL);
  const l3L = rawHockL.distanceTo(rawMtpL);

  const mirrorDir = (a, b) => {
    const d = b.clone().sub(a).normalize();
    d.x = -d.x;
    return d;
  };
  const kneeL = hipL.clone().addScaledVector(mirrorDir(hipR, kneeR), l1L);
  const hockL = kneeL.clone().addScaledVector(mirrorDir(kneeR, hockR), l2L);
  const mtpL = hockL.clone().addScaledVector(mirrorDir(hockR, mtpR), l3L);
  const htoeL = new T.Vector3(-htoeR.x, 0, mtpL.z + (htoeR.z - mtpR.z));

  // Spine & tail joints.
  const lumbo = hipL.clone().add(hipR).multiplyScalar(0.5);
  const thoraxRear = spine0.clone();
  const lumbarMid = thoraxRear.clone().lerp(lumbo, 0.5);
  const chestMid = spine1.clone();

  const tail0 = posOf('bone_24');
  const tail1 = posOf('tripoTail_0');
  const tail2 = posOf('tripoTail_1');
  const tail3 = posOf('tripoTail_2');
  const tail4 = posOf('tripoTail_3');
  const tailDir = tail4.clone().sub(tail3).normalize();
  const tail5 = tail4.clone().addScaledVector(tailDir, 0.105);

  const noseDir = head3.clone().sub(head2).normalize();
  const nose = head3.clone().addScaledVector(noseDir, 0.105);
  const earTipL = earL.clone().add(new T.Vector3(0.01, 0.07, 0.005));
  const earTipR = earR.clone().add(new T.Vector3(-0.01, 0.07, 0.005));

  const joints = {
    thoraxRear: VEC(thoraxRear),
    chestMid: VEC(chestMid),
    lumbarMid: VEC(lumbarMid),
    lumbosacral: VEC(lumbo),
    neckBase: VEC(head0),
    neckMid: VEC(head1),
    occiput: VEC(head2),
    nose: VEC(nose),
    earBaseL: VEC(earL),
    earTipL: VEC(earTipL),
    earBaseR: VEC(earR),
    earTipR: VEC(earTipR),
    scapTopL: VEC(scapTopL),
    shoulderL: VEC(shoulderL),
    elbowL: VEC(elbowL),
    wristL: VEC(wristL),
    mcpL: VEC(mcpL),
    ftoeL: VEC(ftoeL),
    scapTopR: VEC(scapTopR),
    shoulderR: VEC(shoulderR),
    elbowR: VEC(elbowR),
    wristR: VEC(wristR),
    mcpR: VEC(mcpR),
    ftoeR: VEC(ftoeR),
    hipL: VEC(hipL),
    kneeL: VEC(kneeL),
    hockL: VEC(hockL),
    mtpL: VEC(mtpL),
    htoeL: VEC(htoeL),
    hipR: VEC(hipR),
    kneeR: VEC(kneeR),
    hockR: VEC(hockR),
    mtpR: VEC(mtpR),
    htoeR: VEC(htoeR),
    tailBase: VEC(tail0),
    tail0: VEC(tail0),
    tail1: VEC(tail1),
    tail2: VEC(tail2),
    tail3: VEC(tail3),
    tail4: VEC(tail4),
    tail5: VEC(tail5),
  };

  // Virtual skeleton for QuadrupedMotion + exact bind offsets to each GLB bone.
  const dataBones = [];
  const skelBones = [];
  const skelBind = [];
  const bindings = [];
  const shiftMat = new T.Matrix4().makeTranslation(0, shiftY, 0);

  const jointHeadForQ = {
    pelvis: lumbo,
    spine3: thoraxRear,
    chest: chestMid,
    head: head2,
    earL,
    earR,
  };

  for (const entry of BONE_MAP) {
    const glbBone = byName.get(entry.glb);
    const vBone = { matrixWorld: new T.Matrix4() };
    const bindM = new T.Matrix4();
    const glbHead = posOf(entry.glb);

    if (entry.kind === 'Q') {
      const origin = jointHeadForQ[entry.v] || glbHead;
      bindM.makeTranslation(origin.x, origin.y, origin.z);
    } else {
      let dir;
      if (entry.child) {
        dir = posOf(entry.child).sub(glbHead);
      } else if (entry.from) {
        dir = glbHead.clone().sub(posOf(entry.from));
      } else {
        dir = new T.Vector3(...entry.dir);
      }
      writeFrame(bindM, glbHead, dir, X1);
    }

    const glbBindWorld = shiftMat.clone().multiply(glbBone.matrixWorld);
    const relMatrix = bindM.clone().invert().multiply(glbBindWorld);
    vBone.matrixWorld.copy(bindM);

    dataBones.push({ name: entry.v, parent: '' });
    skelBones.push(vBone);
    skelBind.push(bindM);
    bindings.push({ vBone, glbBone, relMatrix });
  }

  for (const extra of EXTRA_VIRTUAL_BONES) {
    const bindM = new T.Matrix4();
    dataBones.push({ name: extra.name, parent: extra.parent });
    skelBones.push({ matrixWorld: bindM.clone() });
    skelBind.push(bindM);
  }

  // Restore actor & model transforms.
  model.position.copy(savedPos);
  model.rotation.y = savedRotY;
  actor.position.copy(savedActorPos);
  actor.quaternion.copy(savedActorQuat);
  actor.updateMatrixWorld(true);

  let pawCallback = null;
  let activeEatPose = null;
  const prevHooksUpdate = foxMotion.hooks?.update;
  const motionSpec = {
    ...foxMotion,
    ...(options.maxBodyPitch != null ? { maxBodyPitch: options.maxBodyPitch } : {}),
    ...(options.finale ? { actions: { ...foxMotion.actions, lie: { ...foxMotion.actions.lie, down: 'front' } } } : {}),
    hooks: {
      ...(foxMotion.hooks || {}),
      update(P, dt, layer) {
        if (prevHooksUpdate) prevHooksUpdate(P, dt, layer);
        if (!activeEatPose || activeEatPose.weight <= 1e-4) return;
        const w = activeEatPose.weight;
        // 肩部随低头下沉（dropF），前腿双骨 IK 自动弯曲肘部并保持前爪稳踩座面不滑动
        P.dropF = T.MathUtils.lerp(P.dropF, activeEatPose.dropF ?? 0.68, w);
        P.dropH = T.MathUtils.lerp(P.dropH, activeEatPose.dropH ?? 0.14, w);
        P.fwd = T.MathUtils.lerp(P.fwd, activeEatPose.fwd ?? 0.045, w);
        P.gaitW = T.MathUtils.lerp(P.gaitW, 0, w * (activeEatPose.gaitWeight ?? 1));
        if (activeEatPose.headTarget) {
          P.headPos.copy(activeEatPose.headTarget);
          P.headW = T.MathUtils.lerp(P.headW, activeEatPose.headWeight ?? 1, w);
          P.headReach = T.MathUtils.lerp(P.headReach, activeEatPose.headReach ?? 1, w);
        }
        P.headPitch = T.MathUtils.lerp(P.headPitch, activeEatPose.headPitch ?? 0.95, w);
        P.headRoll = T.MathUtils.lerp(P.headRoll, activeEatPose.headRoll ?? P.headRoll, w);
        P.headOmega = T.MathUtils.lerp(P.headOmega, activeEatPose.headOmega ?? 2.6, w);
        P.lookW = T.MathUtils.lerp(P.lookW, 0, w);
        P.jaw = T.MathUtils.lerp(P.jaw, activeEatPose.jaw ?? 0, w);
        P.jawOmega = T.MathUtils.lerp(P.jawOmega, 22, w);
      },
    },
  };
  const engine = createQuadrupedMotion({
    species: { motion: motionSpec },
    data: {
      joints,
      refJoints: joints,
      bones: dataBones,
      params: { size: 1 },
      seed: 1,
    },
    skeleton: { bones: skelBones, bind: skelBind },
    ground,
    position: actor.position.clone(),
    heading: actor.rotation.y + Math.PI,
    emit(event, payload) {
      if (event === 'footstep' && pawCallback) {
        pawCallback({
          x: payload.position.x,
          y: payload.position.y,
          z: payload.position.z,
          heading: actor.rotation.y,
          paw: payload.foot,
        });
      }
    },
  });

  const prevPos = new T.Vector3();
  const velocity = new T.Vector3();
  const targetWorld = new T.Matrix4();
  const parentInv = new T.Matrix4();
  const localMat = new T.Matrix4();
  let initialized = false;
  let posture = 'stand';

  return {
    update({ delta, speed = 0, seat = 0, lie = false, lookAt = null, eatPose = null, onPawContact } = {}) {
      const dt = T.MathUtils.clamp(delta || 0, 1e-4, 0.05);
      pawCallback = onPawContact || null;
      activeEatPose = eatPose && eatPose.weight > 1e-4 ? eatPose : null;
      const qHeading = actor.rotation.y + Math.PI;

      if (!initialized || prevPos.distanceToSquared(actor.position) > 0.64) {
        engine.reset(actor.position, qHeading);
        prevPos.copy(actor.position);
        initialized = true;
      }

      const nextPosture = lie ? 'lie' : seat > .01 ? 'sit' : 'stand';
      if (posture !== nextPosture) {
        posture = nextPosture;
        engine.play(posture, lie ? { speed: .8 } : undefined);
      }

      velocity.subVectors(actor.position, prevPos).divideScalar(dt);
      velocity.y = 0;
      if (speed < 0.01 && velocity.lengthSq() < 0.0004) velocity.set(0, 0, 0);
      prevPos.copy(actor.position);

      engine.input.gait = 'walk';
      engine.input.look = lookAt;
      engine.input.follow = {
        position: actor.position,
        velocity,
        heading: qHeading,
      };
      engine.update(dt);

      // Apply world-space virtual bones back to 狐狸.glb's real skeleton.
      actor.updateMatrixWorld(true);
      for (const { vBone, glbBone, relMatrix } of bindings) {
        targetWorld.multiplyMatrices(vBone.matrixWorld, relMatrix);
        parentInv.copy(glbBone.parent.matrixWorld).invert();
        localMat.multiplyMatrices(parentInv, targetWorld);
        localMat.decompose(glbBone.position, glbBone.quaternion, glbBone.scale);
        glbBone.updateMatrixWorld(false);
      }
    },
    dispose() {
      engine.dispose();
    },
  };
}
