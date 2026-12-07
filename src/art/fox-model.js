import * as T from 'three';
import { loadOriginalModel, originalModels } from './source-gltf.js';
import { createFoxQuadruped, FOX_WALK_SPEED } from './fox-quadruped-bridge.js';

export { FOX_WALK_SPEED };

export function createFoxModel(ground, options = {}) {
  const root = new T.Group();
  root.rotation.order = 'YXZ';
  let gait, idleMixer;
  const load = loadOriginalModel(originalModels.fox, (gltf) => {
    gltf.scene.traverse((node) => {
      if (!node.isMesh) return;
      node.frustumCulled = false;
      node.castShadow = true;
      node.receiveShadow = true;
      // A small texture-driven fill keeps the original fur readable from the
      // shadow side in 岸. It reuses the albedo; no new asset or shadow pass.
      if (options.duskFill > 0) {
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (material.isMeshStandardMaterial && material.map && !material.emissiveMap
            && material.emissive.getHex() === 0) {
            material.emissiveMap = material.map;
            material.emissive.setHex(0xffeadb);
            material.emissiveIntensity = options.duskFill;
          }
        }
      }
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
    root, load,
    update({ delta, speed, seat = 0, lie = false, lookAt = null, eatPose = null, onPawContact }) {
      if (gait) {
        gait.update({ delta, speed, seat, lie, lookAt, eatPose, onPawContact });
        return;
      }
      idleMixer?.update(delta);
    },
  };
}
