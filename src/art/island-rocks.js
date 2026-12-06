import { Box3, Group, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from '../act-manager.js';
import { loadOriginalModel } from './source-gltf.js';

const placements = [
  { piece: 'rock12', x: -1.65, z: 2.45, size: 1.06, yaw: .46 },
  { piece: 'rock09', x: 1.69, z: .34, size: .84, yaw: -.56 },
  { piece: 'rock08', x: 1.19, z: -3.14, size: .65, yaw: .30 },
];

export function addIslandRocks(scene, { ground, rocks }) {
  const group = new Group();
  group.name = '岛边与门旁的苔石';
  scene.add(group);

  const load = loadOriginalModel({ original: 'rock_moss_set_02.glb', label: '苔石' }, ({ scene: model }) => {
    if (!group.parent) {
      disposeScene(model);
      return;
    }

    const bounds = new Box3();
    const center = new Vector3();
    const size = new Vector3();
    const down = new Raycaster(new Vector3(), new Vector3(0, -1, 0));

    for (const placement of placements) {
      const stone = model.getObjectByName('rock_moss_set_02_' + placement.piece);
      if (!stone) continue;
      group.add(stone);
      stone.position.set(0, 0, 0);
      stone.rotation.y = placement.yaw;
      bounds.setFromObject(stone, true).getSize(size);
      stone.scale.multiplyScalar(placement.size / Math.max(size.x, size.z));
      bounds.setFromObject(stone, true).getCenter(center);

      // Lower the base into the supporting rock or soil so it sits on the sloped ridge.
      down.ray.origin.set(placement.x, 5, placement.z);
      const ledge = down.intersectObject(rocks, false)[0]?.point.y ?? -Infinity;
      const floor = Math.max(ground(placement.x, placement.z), ledge);
      const inset = (bounds.max.y - bounds.min.y) * .16;
      stone.position.set(placement.x - center.x, floor - bounds.min.y - inset, placement.z - center.z);
      stone.traverse((node) => {
        if (!node.isMesh) return;
        node.frustumCulled = false;
        node.castShadow = true;
        node.receiveShadow = true;
      });
    }
    group.updateMatrixWorld(true);
  }, new GLTFLoader());

  return { group, load, cancel: load.cancel };
}
