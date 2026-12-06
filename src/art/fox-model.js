import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createFoxQuadruped, FOX_WALK_SPEED } from './fox-quadruped-bridge.js';

export { FOX_WALK_SPEED };

export function createFoxModel(ground, options = {}) {
  const root = new T.Group();
  root.rotation.order = 'YXZ';
  let gait, idleMixer;
  new GLTFLoader().load(import.meta.env.BASE_URL + 'models/狐狸.glb', (gltf) => {
    gltf.scene.traverse((node) => {
      if (!node.isMesh) return;
      node.frustumCulled = false;
      node.castShadow = true;
      node.receiveShadow = true;
      const fur = node.material.name === 'FoxFurCards';
      if (fur) {
        node.material.alphaTest = 0.18; node.material.transparent = false;
        node.material.side = T.DoubleSide; node.material.alphaToCoverage = true;
      }
    });
    gltf.scene.rotation.y = Math.PI; // glb 按规范头朝 +Z，行走控制器以 -Z 为前
    root.add(gltf.scene);
    gait = createFoxQuadruped(root, gltf.scene, ground, options);
    if (gait) return;

    const idleClip = T.AnimationClip.findByName(gltf.animations, 'Idle');
    if (idleClip) {
      idleMixer = new T.AnimationMixer(gltf.scene);
      idleMixer.clipAction(idleClip).play();
    }
    const base = new T.Box3().setFromObject(gltf.scene).min.y;
    if (Number.isFinite(base)) gltf.scene.position.y += root.position.y - base;
  });
  return {
    root,
    update({ delta, speed, seat = 0, lie = false, lookAt = null, eatPose = null, onPawContact }) {
      if (gait) {
        gait.update({ delta, speed, seat, lie, lookAt, eatPose, onPawContact });
        return;
      }
      idleMixer?.update(delta);
    },
  };
}
