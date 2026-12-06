import { Box3, Group, MathUtils, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SEATED_HEIGHT = .78;
const STANDING_HEIGHT = 1.75;

function aimBoneWorld(bone, childBone, desiredWorldDir) {
  if (!bone || !childBone) return;
  bone.updateWorldMatrix(true, true);
  const p0 = bone.getWorldPosition(new Vector3());
  const p1 = childBone.getWorldPosition(new Vector3());
  const curDir = p1.sub(p0).normalize();
  const targetDir = desiredWorldDir.clone().normalize();
  if (curDir.lengthSq() < 1e-6 || targetDir.lengthSq() < 1e-6) return;
  const deltaWorldQ = new Quaternion().setFromUnitVectors(curDir, targetDir);
  const parentWorldQ = bone.parent.getWorldQuaternion(new Quaternion());
  const boneWorldQ = bone.getWorldQuaternion(new Quaternion());
  bone.quaternion.copy(parentWorldQ.invert().multiply(deltaWorldQ.multiply(boneWorldQ)));
  bone.updateMatrixWorld(true);
}

// 让站立江岸双臂自然下垂于身体两侧、手肘微松、手指微曲，消除原始 A-pose 僵硬张开感
function relaxStandingArms(model) {
  const applySide = (side, signX) => {
    const arm = model.getObjectByName(`mixamorig${side}Arm`);
    const fore = model.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = model.getObjectByName(`mixamorig${side}Hand`);
    const mid = model.getObjectByName(`mixamorig${side}HandMiddle1`) || hand?.children[0];
    if (!arm || !fore || !hand) return;

    // 大臂顺肩线自然垂落（仅微偏外侧贴合袍袖，不外张、不穿模）
    const upperDir = new Vector3(signX * 0.16, -0.985, 0.02).normalize();
    // 小臂与手掌顺重力垂下，带约 6 度自然放松微曲
    const foreDir = new Vector3(signX * 0.08, -0.992, -0.09).normalize();
    const handDir = new Vector3(signX * 0.04, -0.995, -0.08).normalize();

    aimBoneWorld(arm, fore, upperDir);
    aimBoneWorld(fore, hand, foreDir);
    if (mid) aimBoneWorld(hand, mid, handDir);

    // 手指自然微曲，不僵直像木板
    const curlByJoint = { 1: 12, 2: 18, 3: 12 };
    const fingers = ['Index', 'Middle', 'Ring', 'Pinky'];
    const sign = side === 'Left' ? 1 : -1;
    for (let f = 0; f < fingers.length; f++) {
      const prog = 1 + f * 0.12;
      for (const j of [1, 2, 3]) {
        const bone = model.getObjectByName(`mixamorig${side}Hand${fingers[f]}${j}`);
        if (bone) bone.rotation.z += sign * MathUtils.degToRad(curlByJoint[j] * prog);
      }
    }
    const thumb2 = model.getObjectByName(`mixamorig${side}HandThumb2`);
    if (thumb2) thumb2.rotation.z += sign * MathUtils.degToRad(8);
  };

  // model.rotation.y = Math.PI 时正面朝 -Z：左手在 -X，右手在 +X
  applySide('Left', -1);
  applySide('Right', 1);
  model.updateMatrixWorld(true);
}

export function createWatcher({ onLoaded, onError } = {}) {
  const root = new Group();
  const loader = new GLTFLoader();
  const url = import.meta.env.BASE_URL + 'models/程野model.glb';
  function attachModel({ scene }) {
    // 程野（绿袍、白狐狸面具）盘腿面朝大海。
    scene.rotation.y = Math.PI;
    const bounds = new Box3().setFromObject(scene, true);
    const center = bounds.getCenter(new Vector3());
    const scale = SEATED_HEIGHT / (bounds.max.y - bounds.min.y);
    scene.scale.multiplyScalar(scale);
    scene.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    scene.traverse(node => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = true;
    });
    root.add(scene);
    onLoaded?.();
  }

  let controller;
  async function load(retry = false) {
    controller?.abort();
    const attempt = new AbortController();
    controller = attempt;
    const timeout = setTimeout(() => attempt.abort(), 20000);
    try {
      const result = await fetch(url, { signal: attempt.signal, cache: retry ? 'reload' : 'default' });
      if (!result.ok) throw new Error(`程野模型加载失败：HTTP ${result.status}`);
      const data = await result.arrayBuffer();
      clearTimeout(timeout);
      const model = await loader.parseAsync(data, loader.resourcePath);
      if (controller === attempt) attachModel(model);
    } catch (error) {
      if (controller === attempt) onError(error);
    } finally {
      clearTimeout(timeout);
    }
  }

  if (onError) load();
  else loader.load(url, attachModel);
  return {
    root,
    retry: () => load(true),
    cancel() { const pending = controller; controller = undefined; pending?.abort(); },
  };
}

// 零外部依赖的站立江岸加载器：直接加载 public/models/江岸 model.glb，并将双臂自然下垂
export function createStandingJiangAn({ onLoaded, onError } = {}) {
  const root = new Group();
  let model = null;
  let baseY = 0;
  let phase = 0;

  new GLTFLoader().load(
    import.meta.env.BASE_URL + 'models/江岸 model.glb',
    ({ scene }) => {
      // 模型正面朝 +Z，转 PI 后朝 -Z 面向大海（与原程野朝向一致）
      scene.rotation.y = Math.PI;
      scene.traverse((node) => {
        if (!node.isMesh) return;
        node.frustumCulled = false;
        node.castShadow = true;
        node.receiveShadow = true;
      });
      scene.updateMatrixWorld(true);
      relaxStandingArms(scene);

      const bounds = new Box3().setFromObject(scene, true);
      const center = bounds.getCenter(new Vector3());
      const height = Math.max(bounds.max.y - bounds.min.y, 0.01);
      const scale = STANDING_HEIGHT / height;
      scene.scale.multiplyScalar(scale);
      baseY = -bounds.min.y * scale;
      scene.position.set(-center.x * scale, baseY, -center.z * scale);
      model = scene;
      root.add(scene);
      onLoaded?.(scene);
    },
    undefined,
    (err) => {
      console.error('江岸模型加载失败:', err);
      onError?.(err);
    },
  );

  return {
    root,
    update({ delta = 0 } = {}) {
      if (!model) return;
      phase += Math.min(delta, 0.05) * 1.4;
      model.position.y = baseY + Math.sin(phase) * 0.004;
    },
  };
}
