import * as T from 'three';
import { createIslandWalkingSurface } from './island-walking-surface.js';
import { fetchTexture } from './source-gltf.js';

const width = .54;
const length = 1.08;
const halfWidth = width / 2;
const halfLength = length / 2;
const corner = .027;
const columns = 96;
const rows = 192;
const reliefDepth = .02;
const displacement = /* glsl */ `
  #ifdef USE_DISPLACEMENTMAP
    transformed.y += texture2D(displacementMap, vDisplacementMapUv).x * displacementScale + displacementBias;
  #endif
`;

const placements = [
  { motif: 'seated', name: '抬头坐狐', x: -1.15, z: 6, turn: .075, riseX: .045, riseZ: .017 },
  { motif: 'walking', name: '行走侧狐', x: -.875, z: .185, turn: .09, riseX: -.235, riseZ: -.125 },
  { motif: 'curled', name: '蜷睡狐狸', x: 1.095, z: 2.885, turn: -.15, riseX: -.109, riseZ: -.116 },
  { motif: 'alert', name: '警觉站狐', x: 1.15, z: -1.57, turn: 0, riseX: -.27, riseZ: -.149 },
];

function stoneMaterial(noise) {
  const material = new T.MeshStandardMaterial({ color: '#888682', roughness: .95 });
  material.onBeforeCompile = shader => {
    shader.uniforms.reliefStoneNoise = { value: noise };
    shader.vertexShader = 'varying vec3 vReliefStone;\n' + shader.vertexShader
      .replace('#include <displacementmap_vertex>', displacement)
      .replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvReliefStone = (modelMatrix * vec4(position, 1.)).xyz;');
    shader.fragmentShader = 'uniform sampler2D reliefStoneNoise; varying vec3 vReliefStone;\n'
      + shader.fragmentShader
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        #ifdef USE_AOMAP
          float sunVisibility = texture2D(aoMap, vAoMapUv).g;
          reflectedLight.directDiffuse *= sunVisibility;
          reflectedLight.directSpecular *= sunVisibility;
        #endif
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec2 stoneUV = vReliefStone.xz + vReliefStone.y * vec2(.34, .51);
        vec3 grain = texture2D(reliefStoneNoise, stoneUV * 6.3).rgb;
        vec3 weather = texture2D(reliefStoneNoise, stoneUV * 2.6 + grain.rg * .072).rgb;
        float pale = smoothstep(.58, .695, weather.g - (grain.r - .5) * .15);
        float pit = smoothstep(.69, .81, grain.g);
        float lichen = smoothstep(.61, .724, weather.r - grain.g * .06);
        diffuseColor.rgb *= .85 + grain.r * .26 + (grain.b - .5) * .09 - pit * .23;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.22, 1.30, 1.24), pale * .48);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.62, .70, .43), lichen * .42);
      `);
  };
  return material;
}

function fitCorner(x, z) {
  const a = Math.max(0, Math.abs(x) - halfWidth + corner);
  const b = Math.max(0, Math.abs(z) - halfLength + corner);
  const distance = Math.hypot(a, b);
  const excess = Math.max(0, distance - corner) / (distance || 1);
  return [x - Math.sign(x) * a * excess, z - Math.sign(z) * b * excess];
}

function edgeHeight(x, z) {
  const margin = Math.min(halfWidth - Math.abs(x), halfLength - Math.abs(z));
  return -.016 * (1 - T.MathUtils.smoothstep(margin, 0, .031));
}

function localSurface(placement, ground) {
  const { x, z, turn, riseX, riseZ } = placement;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const world = (a, b) => [x + a * cos + b * sin, z - a * sin + b * cos];
  const slope = (a, b) => a * riseX + b * riseZ;
  let height = -Infinity;
  // Bed each outline on the existing rock triangles without moving them.
  for (let j = 0; j <= 18; j++) {
    for (let i = 0; i <= 10; i++) {
      const [a, b] = fitCorner(width * (i / 10 - .5), length * (j / 18 - .5));
      height = Math.max(height, ground(...world(a, b)) - slope(a, b));
    }
  }
  const approach = -Math.sign(x) * halfWidth;
  const entry = Array.from({ length: rows + 1 }, (_, j) => {
    const b = length * (j / rows - .5);
    const [a, z] = fitCorner(approach, b);
    const step = height + .006 + slope(a, z) - ground(...world(a, z));
    return Math.max(0, step - .045);
  });
  return {
    world,
    local: (px, pz) => [(px - x) * cos - (pz - z) * sin, (px - x) * sin + (pz - z) * cos],
    top(a, b) {
      const row = T.MathUtils.clamp((b / length + .5) * rows, 0, rows);
      const low = Math.floor(row);
      const settle = T.MathUtils.lerp(entry[low], entry[Math.min(rows, low + 1)], row - low);
      const lip = 1 - T.MathUtils.smoothstep(Math.abs(a - approach), 0, .115);
      return height + .022 + slope(a, b) + edgeHeight(a, b) - settle * lip;
    },
  };
}

function slabGeometry(surface) {
  const geometry = new T.PlaneGeometry(width, length, columns, rows).rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const [x, z] = fitCorner(positions.getX(i), positions.getZ(i));
    positions.setXYZ(i, x, surface.top(x, z), z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function socketGeometry(surface, ground) {
  const perimeter = [];
  const rim = (x, z) => perimeter.push(fitCorner(x, z));
  const segments = 24;
  for (let i = 0; i < segments; i++) rim(-halfWidth + width * i / segments, halfLength);
  for (let i = 0; i < segments; i++) rim(halfWidth, halfLength - length * i / segments);
  for (let i = 0; i < segments; i++) rim(halfWidth - width * i / segments, -halfLength);
  for (let i = 0; i < segments; i++) rim(-halfWidth, -halfLength + length * i / segments);
  const positions = [];
  const triangles = [];
  for (let i = 0; i < perimeter.length; i++) {
    const [x, z] = perimeter[i];
    const top = surface.top(x, z) - .0002;
    const baseX = x * 1.014;
    const baseZ = z * 1.009;
    // The outside lip meets the old slope, including hollows below the inset tile.
    const lower = Math.min(top - .028, ground(...surface.world(baseX, baseZ)) - .022);
    positions.push(x, top, z, baseX, lower, baseZ);
    const a = i * 2;
    const b = ((i + 1) % perimeter.length) * 2;
    triangles.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

function reliefMaps(image, { turn, riseX, riseZ }, sun) {
  const canvas = document.createElement('canvas');
  const pixelWidth = canvas.width = columns + 1;
  const pixelHeight = canvas.height = rows + 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, pixelWidth, pixelHeight);
  const pixels = context.getImageData(0, 0, pixelWidth, pixelHeight).data;
  const heights = new Uint8Array(pixelWidth * pixelHeight);
  const normals = new Uint8Array(heights.length * 4);
  const occlusion = new Uint8Array(normals.length);
  const point = (x, y) => Math.min(rows, Math.max(0, y)) * pixelWidth + Math.min(columns, Math.max(0, x));
  const vector = new T.Vector3();
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= columns; x++) heights[point(x, y)] = pixels[((rows - y) * pixelWidth + x) * 4];
  }
  const cos = Math.cos(turn), sin = Math.sin(turn);
  const sunX = sun.x * cos - sun.z * sin;
  const sunV = -sun.x * sin - sun.z * cos;
  const sunRise = Math.max(.035, sun.y - riseX * sunX + riseZ * sunV);
  const horizon = Array.from({ length: 8 }, (_, i) => {
    const angle = i * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const texelX = columns / width;
  const texelY = rows / length;
  const sample = (x, y) => heights[point(Math.round(x), Math.round(y))] * reliefDepth / 255;
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= columns; x++) {
      const dx = (heights[point(x + 1, y)] - heights[point(x - 1, y)]) * reliefDepth * columns / (510 * width);
      const dy = (heights[point(x, y + 1)] - heights[point(x, y - 1)]) * reliefDepth * rows / (510 * length);
      vector.set(-dx, -dy, 1).normalize();
      const component = point(x, y) * 4;
      normals.set([Math.round((vector.x + 1) * 127.5), Math.round((vector.y + 1) * 127.5),
        Math.round((vector.z + 1) * 127.5), 255], component);
      const floor = sample(x, y);
      let ambientHorizon = 0;
      for (const [a, b] of horizon) {
        let rise = 0;
        for (const distance of [.009, .019, .041]) {
          const raised = sample(x + a * distance * texelX, y + b * distance * texelY) - floor;
          rise = Math.max(rise, raised / distance);
        }
        ambientHorizon += T.MathUtils.smoothstep(rise, .03, .67);
      }
      let occluder = 0;
      for (let distance = .007; distance <= .085; distance += .006) {
        const raised = sample(x + sunX * distance * texelX, y + sunV * distance * texelY) - floor;
        occluder = Math.max(occluder, raised - sunRise * distance);
      }
      const ambientVisibility = 1 - .71 * ambientHorizon / horizon.length;
      const solarVisibility = 1 - .82 * T.MathUtils.smoothstep(occluder, .0007, .006);
      occlusion.set([Math.round(ambientVisibility * 255), Math.round(solarVisibility * 255), 255, 255], component);
    }
  }
  function texture(data, format) {
    const map = new T.DataTexture(data, pixelWidth, pixelHeight, format);
    map.repeat.set(columns / pixelWidth, rows / pixelHeight);
    map.offset.set(.5 / pixelWidth, .5 / pixelHeight);
    map.minFilter = map.magFilter = T.LinearFilter;
    map.needsUpdate = true;
    return map;
  }
  const displacement = texture(heights, T.RedFormat);
  const normal = texture(normals, T.RGBAFormat);
  return { heights, displacement, normal, visibility: texture(occlusion, T.RGBAFormat) };
}

// Same four vertices and diagonal as PlaneGeometry, so ground contact matches the displayed surface.
function triangleHeight(x, z, surface, heights) {
  const u = T.MathUtils.clamp((x / width + .5) * columns, 0, columns);
  const v = T.MathUtils.clamp((z / length + .5) * rows, 0, rows);
  const column = Math.min(columns - 1, Math.floor(u));
  const row = Math.min(rows - 1, Math.floor(v));
  const s = u - column, t = v - row;
  function vertex(i, j) {
    const [a, b] = fitCorner(width * (i / columns - .5), length * (j / rows - .5));
    const displacement = (heights?.[(rows - j) * (columns + 1) + i] ?? 0) * reliefDepth / 255;
    return surface.top(a, b) + displacement;
  }
  if (s + t <= 1) return vertex(column, row) * (1 - s - t)
    + vertex(column + 1, row) * s + vertex(column, row + 1) * t;
  return vertex(column + 1, row + 1) * (s + t - 1)
    + vertex(column, row + 1) * (1 - s) + vertex(column + 1, row) * (1 - t);
}

export function addIslandReliefs(scene, ridge, noise, sun) {
  const ground = createIslandWalkingSurface(scene, ridge);
  const group = new T.Group();
  group.name = '石径边的四块狐狸浅浮雕';
  scene.add(group);

  const slabs = placements.map(placement => {
    const surface = localSurface(placement, ground);
    const stone = stoneMaterial(noise);
    const top = new T.Mesh(slabGeometry(surface), stone);
    top.name = placement.name;
    top.receiveShadow = true;
    top.castShadow = true;
    const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
    depth.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <displacementmap_vertex>', displacement);
    };
    top.customDepthMaterial = depth;
    top.geometry.addEventListener('dispose', () => depth.dispose());
    const side = new T.Mesh(socketGeometry(surface, ground), stoneMaterial(noise));
    side.material.side = T.DoubleSide;
    side.receiveShadow = true;
    side.castShadow = true;

    const slab = new T.Group();
    slab.position.set(placement.x, 0, placement.z);
    slab.rotation.y = placement.turn;
    slab.add(top, side);
    group.add(slab);

    const entry = { surface, heights: null };
    const url = import.meta.env.BASE_URL + 'textures/island-reliefs/' + placement.motif + '-height.png';
    fetchTexture(url, '浮雕贴图').then((loaded) => {
      const image = loaded.image;
      loaded.dispose();
      if (!group.parent || !image) return;
      const maps = reliefMaps(image, placement, sun);
      entry.heights = maps.heights;
      stone.displacementMap = maps.displacement;
      stone.displacementScale = reliefDepth;
      stone.normalMap = maps.normal;
      stone.aoMap = maps.visibility;
      stone.aoMapIntensity = .95;
      stone.needsUpdate = true;
      depth.displacementMap = maps.displacement;
      depth.displacementScale = reliefDepth;
      depth.needsUpdate = true;
    }).catch((error) => console.warn('浮雕贴图加载失败', error));
    return entry;
  });

  // Staggered tiles cover existing bedrock only inside their rounded footprint.
  return (x, z) => {
    for (const { surface, heights } of slabs) {
      const [a, b] = surface.local(x, z);
      if (Math.abs(a) > halfWidth || Math.abs(b) > halfLength) continue;
      const [roundedX, roundedZ] = fitCorner(a, b);
      if (Math.abs(a - roundedX) + Math.abs(b - roundedZ) > 1e-6) continue;
      return triangleHeight(a, b, surface, heights);
    }
    return -Infinity;
  };
}
