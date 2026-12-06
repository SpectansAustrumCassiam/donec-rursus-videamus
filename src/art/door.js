import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { addSongDoor, SONG_DOOR_FRAME_HALF_WIDTH, SONG_OPENING_HALF_WIDTH } from './song-door.js';

const half = 0.86;

function woodGrain() {
  // 横向的年轮绕过几个节疤，纵向保留旧木受潮后深浅不同的纤维。
  const width = 128, height = 256;
  const pixels = new Uint8Array(width * height * 4);
  let seed = 1927;
  const hash = (x,y) => {
    let n = Math.imul(x+1927,374761393) ^ Math.imul(y+63,668265263);
    n = Math.imul(n ^ n >>> 13,1274126177);
    return ((n ^ n >>> 16) >>> 0) / 4294967296;
  };
  function noise(x,y) {
    const a = Math.floor(x), b = Math.floor(y);
    let u = x-a, v = y-b;
    u=u*u*(3-2*u); v=v*v*(3-2*v);
    return T.MathUtils.lerp(T.MathUtils.lerp(hash(a,b),hash(a+1,b),u),
      T.MathUtils.lerp(hash(a,b+1),hash(a+1,b+1),u),v);
  }
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const x = i / width, y = j / height;
      const knot = Math.exp(-((x - 0.45) ** 2 * 70 + (y - 0.62) ** 2 * 110));
      const grain = x + Math.sin(y * Math.PI * 2) * 0.018 + knot * 0.14;
      const fibre = noise(grain*72, y*4.7) * .56 + noise(grain*195,y*8.1) * .26 + noise(grain*13,y*2.3) * .18;
      const aged = noise(x*9.5,y*12.5);
      const splits = Math.max(0, noise(grain*101,y*2.3)-.69);
      const tone = 151 + 72*fibre + 24*aged - 135*splits + (seed/4294967296-.5)*13;
      const p = (j * width + i) * 4;
      pixels[p] = tone + 7;
      pixels[p + 1] = tone;
      pixels[p + 2] = tone - 8;
      pixels[p + 3] = 255;
    }
  }
  const texture = new T.DataTexture(pixels, width, height);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function addGardenDoor(root, hinge) {
  const grain = woodGrain();
  const wood = (color) => new T.MeshStandardMaterial({ color, map: grain, roughness: 0.91 });
  const post = wood('#765b4f');
  const cap = wood('#54463e');
  const rails = wood('#92725d');
  const boards = ['#a36751','#995c48','#a9634c','#a46a54'].map(wood);
  const stone = new T.MeshStandardMaterial({ color: '#827f72', roughness: 0.96 });
  const brass = new T.MeshStandardMaterial({ color: '#d2ad6c', metalness: 0.35, roughness: 0.52 });
  const iron = new T.MeshStandardMaterial({ color: '#514c41', metalness: 0.62, roughness: 0.66 });
  const parts = [];
  function add(parent, geometry, material, px, py, pz) {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  function box(parent, width, height, depth, material, px, py, pz, bevel = 0.012) {
    const shape = new RoundedBoxGeometry(width, height, depth, 1, bevel);
    if (material.map) {
      const uv = shape.attributes.uv;
      const across = width > 2 * height;
      for (let i=0;i<uv.count;i++) {
        const u=uv.getX(i), v=uv.getY(i);
        uv.setXY(i, (across?v:u)*.78 + px*.31, (across?u:v)*.88 + py*.069);
      }
    }
    return add(parent,shape,material,px,py,pz);
  }

  for (const sign of [-1, 1]) {
    box(root, 0.36, 0.20, 0.42, stone, sign * 0.98, 0.08, 0, 0.025);
    parts.push(box(root, 0.24, 2.77, 0.26, post, sign * 0.98, 1.52, 0));
    box(root, 0.29, 0.08, 0.29, cap, sign * 0.98, 0.22, 0);
  }
  parts.push(box(root, 2.28, 0.25, 0.32, post, 0, 2.77, 0));
  box(root, 2.46, 0.09, 0.43, cap, 0, 2.93, 0);
  box(root, 2.35, 0.055, 0.35, rails, 0, 3, 0);
  box(root, 1.73, 0.09, 0.31, stone, 0, 0.045, 0);
  const width = 1.70;
  for (let i = 0; i < 6; i++) {
    parts.push(box(hinge, width / 6 - 0.006, 2.55, 0.102, boards[i % 4],
      (i + 0.5) * width / 6, 1.28, 0, 0.006));
  }
  for (const sign of [-1, 1]) {
    const face = sign * 0.063;
    for (const plankX of [0.095, width - 0.095]) {
      box(hinge, 0.15, 2.52, 0.043, rails, plankX, 1.28, face);
    }
    for (const railY of [0.19, 1.11, 2.39]) {
      box(hinge, width - 0.14, 0.13, 0.056, rails, width / 2, railY, face);
    }
  }
  for (const strapY of [0.32, 2.23]) {
    box(hinge, 0.46, 0.075, 0.027, iron, 0.23, strapY, 0.095);
    for (const sx of [0.09, 0.36]) {
      add(hinge, new T.SphereGeometry(0.018, 8, 6), brass, sx, strapY, 0.111);
    }
  }
  const boss = add(hinge, new T.CylinderGeometry(0.085, 0.085, 0.035, 12), iron, 1.43, 1.37, 0.086);
  boss.rotation.x = Math.PI / 2;
  add(hinge, new T.TorusGeometry(0.082, 0.013, 8, 20), brass, 1.43, 1.30, 0.13);
  const seam = box(root, 0.017, 2.52, 0.018,
    new T.MeshBasicMaterial({ color: new T.Color('#ffcf8a').multiplyScalar(5) }), half - 0.004, 1.36, -0.012, 0.003);
  seam.castShadow = false;
  return { obstacles: parts, seam };
}

export function createDoor(scene, x, y, z, garden = false, { startOpen = false, warmReveal = true } = {}) {
  const root = new T.Group();
  root.position.set(x, y, z);
  scene.add(root);
  const hinge = new T.Group();
  if (garden) hinge.position.set(-half, 0.08, 0);
  root.add(hinge);
  const { obstacles, seam, reveal, setHandleHint, updateEffects } = garden
    ? addGardenDoor(root, hinge)
    : addSongDoor(root, hinge, { warmReveal });
  const duration = garden ? 1 : 1.2;
  const openAngle = garden ? 1.53 : Math.PI / 2;
  const walkableAt = garden ? 0.78 : duration;
  const clearance = garden ? 0.71 : SONG_OPENING_HALF_WIDTH - .066;
  const width = garden ? 1.2 : SONG_DOOR_FRAME_HALF_WIDTH;
  const focusPoint = new T.Vector3(x, y + 1.12, z);
  let elapsed = startOpen ? duration : 0;
  let opened = startOpen;
  if (startOpen) {
    hinge.rotation.y = openAngle;
    if (seam) seam.visible = false;
    reveal?.(1);
  }
  root.updateMatrixWorld(true);
  let handleHint = false;
  return {
    group: root,
    obstacles,
    focusPoint,
    get opened() { return opened; },
    get walkable() { return elapsed >= walkableAt; },
    open() {
      opened = true;
      if (handleHint) {
        handleHint = false;
        setHandleHint?.(false);
      }
    },
    setHandleHint(enabled) {
      if (handleHint === enabled) return;
      handleHint = enabled;
      setHandleHint?.(enabled);
    },
    update(delta) {
      if (!opened) return;
      if (elapsed < duration) {
        elapsed = Math.min(duration, elapsed + delta);
        const time = elapsed / duration;
        const swing = time * time * (3 - 2 * time);
        hinge.rotation.y = openAngle * swing;
        if (seam) seam.visible = elapsed < 0.12;
        reveal?.(swing);
        hinge.updateMatrixWorld(true);
      }
      updateEffects?.(delta);
    },
    within(position) {
      const distance = Math.hypot(position.x - x, position.z - z);
      return garden ? distance <= 2.5 : distance < 2.5;
    },
    constrain(position, previous) {
      const dx = Math.abs(position.x - x);
      const closed = elapsed < walkableAt;
      const depth = closed && !garden ? 0.50 : 0.25;
      if (dx > width || Math.abs(position.z - z) > depth) return;
      if (dx > clearance || closed) {
        position.z = z + (previous.z >= z ? depth : -depth);
      }
    },
    crossed(position, previous) {
      if (elapsed < walkableAt || (position.z >= z) === (previous.z >= z)) return false;
      const t = (z - previous.z) / (position.z - previous.z);
      return Math.abs(T.MathUtils.lerp(previous.x, position.x, t) - x) < clearance;
    },
  };
}
