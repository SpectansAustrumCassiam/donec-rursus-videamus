import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createAsyncLoad, fetchGltf } from './source-gltf.js';

const dropHeight = 10;
const gravity = 9.81;
const fallTime = Math.sqrt(2 * dropHeight / gravity);
const reboundSpeed = 1.4;
const minimumSpacing = .6;
const eggRadius = .175;
const burstLength = .62;
const arc = [
  [-.06, 1.48], [-.86, 1.61], [.76, 1.57], [-1.49, 1.98],
  [1.43, 1.96], [-.74, 2.44], [.51, 2.47],
  [-1.7, 2.72], [1.36, 2.82], [.02, 3.14],
];

function steelEnvironment() {
  const width = 96, height = 48;
  const pixels = new Uint8Array(width * height * 4);
  const sky = new T.Color('#b3c7e4'), clouds = new T.Color('#f1eadd');
  const shade = new T.Color('#525962'), snow = new T.Color('#bdcbd7');
  const color = new T.Color();
  for (let y = 0; y < height; y++) {
    const elevation = Math.sin(Math.PI * ((y + .5) / height - .5));
    for (let x = 0; x < width; x++) {
      const heading = (x + .5) / width * Math.PI * 2;
      const bank = .5 + .5 * Math.cos(2 * heading + 2.6 * elevation) * Math.cos(3 * heading - 4 * elevation);
      if (elevation > 0) {
        color.copy(sky).lerp(clouds, T.MathUtils.lerp(bank * .45, .94, Math.exp(-elevation * 5)));
      } else {
        color.copy(shade).lerp(snow, T.MathUtils.lerp(bank * .47 + .16, .9, Math.exp(elevation * 5)));
      }
      color.convertLinearToSRGB();
      const i = (y * width + x) * 4;
      pixels[i] = Math.round(color.r * 255);
      pixels[i + 1] = Math.round(color.g * 255);
      pixels[i + 2] = Math.round(color.b * 255);
      pixels[i + 3] = 255;
    }
  }
  const texture = new T.DataTexture(pixels, width, height, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.mapping = T.EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function makeSnowBurst(scene, reducedMotion) {
  const count = reducedMotion ? 12 : 24;
  const chips = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
    new T.MeshBasicMaterial({ color: '#f1f6fb', transparent: true, depthWrite: false }), count);
  chips.name = 'winter-stoat-impact-snow';
  chips.frustumCulled = false;
  chips.visible = false;
  scene.add(chips);
  const origin = new T.Vector3();
  const transform = new T.Object3D();
  let elapsed = burstLength;

  return {
    start(point) {
      elapsed = 0;
      origin.copy(point);
    },
    update(delta) {
      elapsed += delta;
      chips.visible = elapsed < burstLength;
      if (!chips.visible) return;
      chips.material.opacity = .74 * (1 - T.MathUtils.smoothstep(elapsed, .17, burstLength));
      for (let i = 0; i < count; i++) {
        const angle = i * 2.39996323;
        const speed = .23 + (i % 7) * .12;
        const distance = .049 + speed * elapsed;
        const lift = Math.max(0, (.65 + (i % 5) * .29) * elapsed - 2.7 * elapsed ** 2);
        transform.position.set(origin.x + Math.cos(angle) * distance, origin.y + .012 + lift,
          origin.z + Math.sin(angle) * distance);
        transform.scale.setScalar((.007 + (i % 5) * .0028) * (1 - elapsed * .48));
        transform.updateMatrix();
        chips.setMatrixAt(i, transform.matrix);
      }
      chips.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      chips.removeFromParent();
      chips.geometry.dispose();
      chips.material.dispose();
      chips.dispose();
    },
  };
}

function releaseModel(model) {
  const resources = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    resources.add(object.geometry);
    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  model.removeFromParent();
  resources.forEach(resource => resource.dispose());
}

export function createWinterStoatProps(scene, {
  stoat, ground, surface, isOnGround, constrain, obstacles = [], reducedMotion, onLand,
}) {
  const button = new T.Group();
  button.name = 'winter-stoat-button';
  const contact = new T.Vector3();
  button.userData.contact = contact;
  const drops = [];
  const eggs = [];
  const burst = makeSnowBurst(scene, reducedMotion);
  const down = new T.Vector3(0, -1, 0);
  const ray = new T.Raycaster(new T.Vector3(), down, 0, 10);
  const probe = new T.Vector3();
  let buttonModel, eggModel, disposed = false, loaded = false;
  let buttonRest = 0;

  function snowHeight(x, z) {
    const estimate = ground(x, z);
    if (!surface) return estimate;
    ray.ray.origin.set(x, estimate + 3, z);
    return ray.intersectObject(surface, false)[0]?.point.y ?? estimate;
  }

  function locateDrops() {
    for (const [x, z] of arc) {
      const point = stoat.localToWorld(new T.Vector3(x, 0, z));
      if (!isOnGround(point.x - eggRadius, point.z - eggRadius) ||
          !isOnGround(point.x + eggRadius, point.z + eggRadius)) continue;
      if (constrain) {
        constrain(probe.copy(point));
        if (probe.distanceToSquared(point) > .0001) continue;
      }
      if (obstacles.some(obstacle => Math.hypot(point.x - obstacle.x, point.z - obstacle.z)
          < obstacle.radius + eggRadius + .10)) continue;
      if (drops.some(other => Math.hypot(point.x - other.x, point.z - other.z) < minimumSpacing)) continue;
      point.y = snowHeight(point.x, point.z);
      drops.push(point);
      if (drops.length === 7) return;
    }
    throw new Error('雪貂机关前方没有七处可用的钢蛋落点。');
  }

  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const loadState = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const [green, steel] = await Promise.allSettled([
      fetchGltf({ original: '绿色按钮.glb', label: '绿色按钮' }, { refresh: isRetry, loader: new GLTFLoader() }),
      fetchGltf({ original: '钢蛋.glb', label: '钢蛋' }, { refresh: isRetry, loader: new GLTFLoader() }),
    ]);
    const nextButton = green.status === 'fulfilled' ? green.value.scene : null;
    const nextEgg = steel.status === 'fulfilled' ? steel.value.scene : null;
    if (disposed || isCancelled() || !nextButton || !nextEgg) {
      if (nextButton) releaseModel(nextButton);
      if (nextEgg) releaseModel(nextEgg);
      if (!disposed && !isCancelled()) {
        throw new AggregateError([green.reason, steel.reason].filter(Boolean), '雪貂机关道具加载失败');
      }
      return;
    }
    buttonModel = nextButton;
    eggModel = nextEgg;
    const reflection = steelEnvironment();
    buttonModel.traverse(object => { if (object.isMesh) { object.frustumCulled = false; object.receiveShadow = true; } });
    eggModel.traverse(object => {
      if (!object.isMesh) return;
      object.frustumCulled = false;
      object.castShadow = object.receiveShadow = true;
      object.material.envMap = reflection;
    });

    // -Z is the side away from the carved face. The plinth's back edge is about .22 m from center.
    stoat.updateWorldMatrix(true, false);
    surface?.updateWorldMatrix(true, false);
    const back = stoat.localToWorld(new T.Vector3(0, 0, -.77));
    const size = new T.Box3().setFromObject(buttonModel);
    buttonRest = snowHeight(back.x, back.z) - size.min.y - .002;
    button.position.set(back.x, buttonRest, back.z);
    contact.copy(button.position);
    contact.y += size.max.y;
    drops.length = 0;
    locateDrops();
    button.clear();
    button.add(buttonModel);
    button.updateMatrixWorld(true);
    if (!button.parent) scene.add(button);
    loaded = true;
    resolveReady();
  }, { label: '雪貂机关' });

  return {
    ready, load: loadState, button, contact, drops,
    setDepression(depth) { button.position.y = buttonRest - T.MathUtils.clamp(depth, 0, .01); },
    drop(index) {
      const point = drops[index];
      if (!loaded || disposed || !point || eggs[index]) return false;
      const egg = eggModel.clone();
      egg.name = `winter-stoat-egg-${index + 1}`;
      egg.position.copy(point);
      egg.position.y += dropHeight;
      egg.rotation.y = index * .71;
      scene.add(egg);
      eggs[index] = { egg, point, elapsed: 0 };
      return true;
    },
    update(delta) {
      burst.update(delta);
      eggs.forEach((fall, index) => {
        if (!fall.point) return;
        const { egg, point, elapsed } = fall;
        fall.elapsed += delta;
        if (fall.elapsed < fallTime) {
          egg.position.y = point.y + dropHeight - .5 * gravity * fall.elapsed ** 2;
          return;
        }
        if (elapsed < fallTime) {
          burst.start(point);
          onLand(index);
        }
        const bounceTime = fall.elapsed - fallTime;
        const lift = Math.max(0, reboundSpeed * bounceTime - .5 * gravity * bounceTime ** 2);
        egg.position.y = point.y + lift;
        if (bounceTime >= 2 * reboundSpeed / gravity) eggs[index] = { egg };
      });
    },
    dispose() {
      disposed = true;
      loadState.cancel();
      button.removeFromParent();
      eggs.forEach(fall => fall.egg.removeFromParent());
      if (buttonModel) releaseModel(buttonModel);
      if (eggModel) releaseModel(eggModel);
      burst.dispose();
    },
  };
}
