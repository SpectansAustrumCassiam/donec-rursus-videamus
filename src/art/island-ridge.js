import * as T from 'three';
import { seeded } from './coast-atmosphere.js';

const { clamp, lerp, smoothstep } = T.MathUtils;
const start = -7.4;
const end = 9.6;
const midpoint = (start + end) / 2;
const halfLength = (end - start) / 2;
const tau = Math.PI * 2;
const doorZ = -3.4;
const doorRelief = .11 * Math.sin(doorZ * .7) + .065 * Math.sin(doorZ * 2) + .036 * Math.sin(doorZ * 5.5);

function center(z) {
  return 0.24 * Math.sin((z + 3.4) * 0.46) + 0.095 * Math.sin((z + 3.4) * 1.29);
}

function halfWidth(z) {
  const t = (z - midpoint) / halfLength;
  const outline = 2.48 + t * 0.39 + 0.17 * Math.sin(z * 1.06) + 0.11 * Math.cos(z * 2.28);
  return Math.sqrt(Math.max(0, 1 - t * t)) * outline;
}

export function ridgeDistance(x, z) {
  return Math.min(z - start, end - z, halfWidth(z) - Math.abs(x - center(z)));
}

// 海岸泡沫和地形共用这条轮廓。
export const ridgeShader = /* glsl */ `
  float coastline(vec2 p) {
    float t = (p.y - ${midpoint.toFixed(1)}) / ${halfLength.toFixed(1)};
    float center = 0.24 * sin((p.y + 3.4) * 0.46) + 0.095 * sin((p.y + 3.4) * 1.29);
    float outline = 2.48 + t * 0.39 + 0.17 * sin(p.y * 1.06) + 0.11 * cos(p.y * 2.28);
    float width = sqrt(max(0.0, 1.0 - t * t)) * outline;
    return min(min(p.y - (${start.toFixed(1)}), ${end.toFixed(1)} - p.y), width - abs(p.x - center));
  }
`;

function shoulderHeight(z) {
  return .66 + .77 * Math.exp(-((z + 3.6) ** 2) / 29);
}

export function trailBlend(x, z) {
  const across = 1 - smoothstep(Math.abs(x - center(z)), .64, 1.48);
  return across * smoothstep(z, -6.1, -4.5) * (1 - smoothstep(z, 7.35, 8.65));
}

export function ridgeGround(x, z) {
  const distance = ridgeDistance(x, z);
  if (distance < 0) return Math.max(-1.35, distance * 0.42);
  const shoulder = shoulderHeight(z);
  const height = shoulder + 0.11 * Math.sin(z * 0.7 - x * 1.7)
    + 0.065 * Math.sin(z * 2.0 + x * 4.7) + 0.036 * Math.sin(z * 5.5 - x * 3.4);
  // Keep the broad rise and a low roll on the trail, and hold the original elevation at the door.
  const fromDoor = z - doorZ;
  const trail = shoulder + .066 * Math.sin(fromDoor * 1.55) + doorRelief * Math.exp(-((fromDoor / 1.45) ** 2))
    - .024 * (x - center(z)) ** 2;
  return smoothstep(distance, 0, 1.17) ** 0.64 * lerp(height, trail, trailBlend(x, z));
}

export function shaleMaterial(noise, rock) {
  const material = new T.MeshStandardMaterial({
    vertexColors: true, roughness: rock ? 0.92 : 1, flatShading: rock,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tMineral = { value: noise };
    shader.vertexShader = 'varying vec3 vRidgeStone;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvRidgeStone = position;',
    );
    shader.fragmentShader = `uniform sampler2D tMineral; varying vec3 vRidgeStone;
      vec3 ridgeTriplanar(vec3 p, vec3 weights) {
        return texture2D(tMineral, p.yz).rgb * weights.x
          + texture2D(tMineral, p.xz).rgb * weights.y
          + texture2D(tMineral, p.xy).rgb * weights.z;
      }
      ` + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 p = vRidgeStone;
        vec3 weights = pow(abs(normalize(cross(dFdx(p), dFdy(p)))), vec3(4.));
        weights /= max(dot(weights, vec3(1.)), 1.e-4);
        vec3 coarse = ridgeTriplanar(p * .48, weights);
        vec3 mineral = ridgeTriplanar(p * 2.6 + coarse * .045, weights);
        float fine = ridgeTriplanar(p * 10.5, weights).b;
        float layer = (p.y + .12 * p.x - .085 * p.z) * 65. + coarse.r * 8. + mineral.r * 3.;
        float fissure = smoothstep(.83, .98, sin(layer)) * (1. - smoothstep(.6, 2.8, fwidth(layer)));
        float wet = smoothstep(.035, .36 + coarse.g * .2, p.y);
        float ridgeBump = .015 * (mineral.g + fine * .18 - fissure * .22);
        diffuseColor.rgb *= mix(.48, 1., wet) *
          (.68 + .41 * coarse.g + .29 * mineral.r + .12 * fine - .22 * fissure);
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        vec3 stoneX = dFdx(-vViewPosition), stoneY = dFdy(-vViewPosition);
        vec3 stoneRx = cross(stoneY, normal), stoneRy = cross(normal, stoneX);
        float stoneDet = dot(stoneX, stoneRx);
        vec3 grit = sign(stoneDet) * (dFdx(ridgeBump) * stoneRx + dFdy(ridgeBump) * stoneRy);
        normal = normalize(max(abs(stoneDet), 1.e-8) * normal - grit);
      `);
  };
  return material;
}

function geometry(positions, colors, indices) {
  const result = new T.BufferGeometry();
  result.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  result.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

function rockCore(scene, noise, next) {
  const positions = [], colors = [], indices = [];
  const tint = new T.Color(), stone = new T.Color('#8b8088'), soil = new T.Color('#554d41');
  const nx = 68, nz = 120;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const z = lerp(start - 2, end + 2, j / nz) + (next() - 0.5) * 0.08;
      const x = lerp(-4.35, 4.35, i / nx) + (next() - 0.5) * 0.06;
      const margin = ridgeDistance(x, z);
      positions.push(x, ridgeGround(x, z), z);
      const patch = 0.5 + 0.24 * Math.sin(x * 4.3 - z * 0.97) +
        0.19 * Math.sin(z * 2.08 + x * 1.6) + 0.07 * Math.sin(x * 11.1 + z * 5.7);
      const path = Math.exp(-((x - center(z)) ** 2) / 0.43);
      tint.copy(soil).lerp(stone, clamp(patch * 0.75 + path * 0.48, 0, 1));
      tint.multiplyScalar(lerp(0.76, 1.08, smoothstep(margin, -0.3, 1.5)) * (0.91 + next() * 0.18));
      colors.push(tint.r, tint.g, tint.b);
      if (i < nx && j < nz) {
        const a = j * (nx + 1) + i, b = a + nx + 1;
        if ((i + j) % 2 === 0) indices.push(a, b, a + 1, a + 1, b, b + 1);
        else indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
  }
  const mesh = new T.Mesh(geometry(positions, colors, indices), shaleMaterial(noise, false));
  mesh.name = '石脊与沿脊小径';
  mesh.receiveShadow = true;
  scene.add(mesh);
}

const reefs = [
  [-4.55, 7.5, 1.12, 0.99, 0.76], [4.8, 6.4, 0.76, 0.62, 0.54],
  [-4.02, 4.2, 0.72, 0.53, 0.56], [3.95, 3.5, 0.56, 0.45, 0.84],
  [-6.25, 1.1, 1.02, 0.58, 0.59], [5.33, 0.2, 1.04, 0.51, 0.64],
  [-3.79, -0.8, 0.56, 0.55, 0.45], [4.12, -3.45, 0.68, 0.57, 0.43],
  [-5.35, -4.7, 0.86, 0.53, 0.64], [6.3, -6.1, 1.19, 0.74, 0.92],
  [-3.55, -8.3, 0.67, 0.42, 0.53], [2.52, -8.27, 0.57, 0.52, 0.59],
  [-2.51, 10.7, 0.58, 0.46, 0.79], [2.0, 10.87, 0.71, 0.48, 0.52],
];

function ledges(scene, noise, next) {
  const positions = [], indices = [], colors = [];
  const occupied = [], solids = [];
  const slate = new T.Color('#746e7b'), warm = new T.Color('#a39185');
  const wet = new T.Color('#514746'), shadow = new T.Color('#4b4750');
  const tint = new T.Color(), body = new T.Color();

  function block(x, z, width, height, depth, y, turn, { cover = true, solid = false, reef = false } = {}) {
    const corners = width > 0.48 ? 8 : 6;
    const cos = Math.cos(turn), sin = Math.sin(turn);
    const tilt = (next() - 0.5) * 0.28;
    const pitch = (next() - 0.5) * 0.20;
    const skirt = [
      { rise: 0., radius: 0.88 },
      { rise: 0.33, radius: 1.01 },
      { rise: 0.72 + 0.11 * next(), radius: 0.92 },
      { rise: 1., radius: 0.38 + 0.36 * next() },
    ];
    const first = positions.length / 3;
    const outline = Array.from({ length: corners }, (_, i) => {
      const a = tau * (i + (next() - 0.5) * 0.47) / corners;
      const r = 0.87 + next() * 0.26;
      return [Math.cos(a) * r, Math.sin(a) * r, (next() - 0.5) * 0.31];
    });
    body.copy(reef ? wet : slate).lerp(warm, 0.05 + next() * 0.37);
    const lean = (next() - 0.5) * 0.36;
    for (let k = 0; k < skirt.length; k++) {
      const { rise, radius } = skirt[k];
      for (let i = 0; i < corners; i++) {
        const [vx, vz, bump] = outline[i];
        const sx = width * (vx * radius + lean * rise);
        const sz = depth * (vz * radius - 0.12 * rise);
        const px = x + sx * cos - sz * sin;
        const pz = z + sx * sin + sz * cos;
        let yy = y + height * (rise + bump * (0.58 + rise * 0.42)) + sx * tilt + sz * pitch;
        const trail = reef ? 0 : trailBlend(px, pz);
        if (trail > 0) {
          // Pebbles within the walking lane sit nearly flush and leave its rolling profile intact.
          yy = lerp(yy, Math.min(yy, ridgeGround(px, pz) + .012 * rise), trail);
        }
        positions.push(px, yy, pz);
        tint.copy(shadow).lerp(body, 0.76 + 0.22 * rise).lerp(warm, rise * 0.19)
          .multiplyScalar(0.91 + (next() - 0.5) * 0.19 + bump * 0.23);
        colors.push(tint.r, tint.g, tint.b);
        if (k < skirt.length - 1) {
          const a = first + k * corners + i;
          const b = first + k * corners + (i + 1) % corners;
          indices.push(a, a + corners, b, a + corners, b + corners, b);
        }
      }
    }
    const cap = first + (skirt.length - 1) * corners;
    for (let i = 1; i < corners - 1; i++) indices.push(cap, cap + i + 1, cap + i);
    const footprint = { x, z, rx: width, rz: depth, cos, sin };
    if (cover) occupied.push(footprint);
    if (solid) solids.push(footprint);
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < 13; i++) {
      const z = -6.45 + i * 1.17 + (next() - 0.5) * 0.81;
      const width = halfWidth(z);
      const lateral = Math.max(0.90, width * (0.72 + next() * 0.14));
      const x = center(z) + side * lateral;
      const rx = Math.min((0.54 + next() * 0.51) * smoothstep(width, 0.2, 1.4), lateral - 0.63);
      const rz = 0.69 + next() * 0.70;
      const height = 0.30 + next() * 0.46;
      block(x, z, rx, height, rz, ridgeGround(x, z) - height * 0.43, side * 0.19 + (next() - 0.5) * 0.23, { solid: true });

      const seaward = center(z) + side * (width - 0.13 + next() * 0.35);
      block(seaward, z + 0.22, 0.38 + next() * 0.29, height * 0.94, rz * 0.84,
        Math.max(-0.29, ridgeGround(seaward, z + 0.22) - 0.31), side * 0.34, { solid: true });
    }
  }

  for (let i = 0; i < 250; i++) {
    const z = lerp(start, end, next()), x = center(z) + (next() - 0.5) * 2 * halfWidth(z);
    if (ridgeDistance(x, z) < 0.15) continue;
    const path = Math.abs(x - center(z)) < 0.63;
    const radius = lerp(0.045, path ? 0.27 : 0.43, next() ** 2);
    const height = radius * (path ? 0.42 : 0.8);
    block(x, z, radius, height, radius * (0.60 + next() * 0.75), ridgeGround(x, z) - height * 0.72,
      next() * tau, { cover: !path && radius > 0.15 });
  }

  for (const [x, z, rx, height, rz] of reefs) {
    block(x, z, rx, height, rz, -height * (0.37 + next() * 0.19), (next() - 0.5) * 0.84,
      { cover: false, reef: true });
  }

  const rocks = new T.Mesh(geometry(positions, colors, indices), shaleMaterial(noise, true));
  rocks.name = '棱角风化页岩与离岸碎礁';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  scene.add(rocks);
  return { rocks, occupied, solids };
}

function inFootprint(x, z, { x: cx, z: cz, rx, rz, cos, sin }, margin, radius = 1) {
  const dx = x - cx, dz = z - cz;
  return ((dx * cos + dz * sin) / (rx + margin)) ** 2
    + ((-dx * sin + dz * cos) / (rz + margin)) ** 2 < radius ** 2;
}

export function buildRidge(scene, noise) {
  const next = seeded(5477);
  rockCore(scene, noise, next);
  const { rocks, occupied, solids } = ledges(scene, noise, next);
  function withinRidge(position) {
    position.z = clamp(position.z, start + 0.47, end - 0.42);
    const offset = center(position.z);
    const width = Math.max(0, halfWidth(position.z) - 0.23);
    position.x = clamp(position.x, offset - width, offset + width);
  }
  return {
    ground: ridgeGround, rocks,
    plantable(x, z) {
      const distance = ridgeDistance(x, z);
      if (distance < 0.22 || occupied.some((shape) => inFootprint(x, z, shape, 0.015, 0.88))) return 0;
      const path = Math.abs(x - center(z));
      return smoothstep(distance, 0.22, 0.68) * lerp(0.09, 1, smoothstep(path, 0.28, 0.84));
    },
    constrain(position, previous) {
      withinRidge(position);
      if (solids.some((shape) => inFootprint(position.x, position.z, shape, 0.03, 0.87))) {
        position.x = previous.x;
        if (solids.some((shape) => inFootprint(position.x, position.z, shape, 0.03, 0.87))) {
          position.z = previous.z;
        }
        withinRidge(position);
      }
    },
  };
}
