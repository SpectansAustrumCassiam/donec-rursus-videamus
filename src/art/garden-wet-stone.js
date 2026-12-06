import * as T from 'three';
import { loadTrackedTexture } from './source-gltf.js';

export function createGardenStoneMaterials(renderer) {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const base = import.meta.env.BASE_URL + 'textures/garden-wet/';
  const loads = [];
  function map(file, color) {
    const entry = loadTrackedTexture(base + file, '园林贴图', (texture) => {
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.anisotropy = anisotropy;
      if (color) texture.colorSpace = T.SRGBColorSpace;
    });
    loads.push({ label: '园林贴图', load: entry.load });
    return entry.texture;
  }
  function stone(name, resolution, tint, roughness, coat, normal) {
    const maps = ['diff', 'nor_gl', 'rough'].map((kind, index) =>
      map(`${name}_${kind}_${resolution}.jpg`, index === 0));
    const material = new T.MeshPhysicalMaterial({
      color: tint, map: maps[0], normalMap: maps[1], roughnessMap: maps[2],
      normalScale: new T.Vector2(normal, normal), roughness, metalness: .025,
      clearcoat: coat, clearcoatRoughness: .27, flatShading: false,
      vertexColors: true, side: T.DoubleSide,
    });
    material.name = `${name} · wet PBR`;
    return material;
  }
  const bridge = stone('slate_floor', '4k', '#d3dde1', .54, .41, .50);
  // The slate albedo is very dark under the garden's overcast sky. Keep its
  // patterned detail readable while preserving the wet diffuse contrast.
  bridge.color.multiplyScalar(2.35);
  return {
    main: stone('stone_pavers', '2k', '#bec5c4', .49, .33, .56),
    bridge,
    small: stone('mossy_cobblestone', '2k', '#a7afa7', .52, .28, .57),
    shore: stone('seaworn_stone_tiles', '2k', '#bcc1bc', .51, .31, .56),
    loads,
    cancel() {
      for (const { load } of loads) load.cancel?.();
    },
  };
}

export function projectPavingUV(mesh, scale = 1) {
  const positions = mesh.geometry.attributes.position;
  const uv = new Float32Array(positions.count * 2);
  for (let i = 0; i < positions.count; i++) {
    uv[2 * i] = (positions.getX(i) + positions.getY(i) * .37) * scale;
    uv[2 * i + 1] = -(positions.getZ(i) + positions.getY(i) * .61) * scale;
  }
  mesh.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  return mesh;
}
