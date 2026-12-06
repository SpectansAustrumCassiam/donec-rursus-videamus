import * as T from 'three';
import { seeded } from './coast-atmosphere.js';
import { garden } from './coast-land.js';

const tau = Math.PI * 2;
const mix = T.MathUtils.lerp;
const V = (x, y, z) => new T.Vector3(x, y, z);
const rgb = (array, color) => array.push(color.r, color.g, color.b);

function plantMaterial(clock, map = null) {
  const mat = new T.MeshStandardMaterial({
    vertexColors: true, roughness: 0.96, side: T.DoubleSide, map,
    alphaTest: map ? 0.31 : 0, alphaToCoverage: Boolean(map),
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = clock;
    shader.vertexShader = 'uniform float windTime; attribute vec2 wind;\n'
      + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        float gust = sin(position.z * 0.55 + position.x * 0.38 + windTime * 2.1) + 0.6 * sin(position.x * 0.21 - position.z * 0.13 + windTime * 0.9);
        float flutter = sin(wind.y + windTime * 4.6 + gust * 1.15);
        transformed.x -= wind.x * (1.5 + gust * 1.5 + flutter * 0.55);
        transformed.y -= wind.x * (0.35 + 0.3 * gust);
        transformed.z += wind.x * 0.22 * sin(wind.y - windTime * 1.36);
      `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal *= faceDirection;');
  };
  return mat;
}

export function addGrass(scene, beach, ground, distance, clock) {
  const next = seeded(beach ? 38991 : 4771);
  const positions = [], colors = [], normals = [], winds = [], indices = [];
  const shadow = new T.Color(beach ? '#704253' : '#3c624b');
  const green = new T.Color(beach ? '#9a6570' : '#5f8a5c');
  const straw = new T.Color(beach ? '#c38b82' : '#8fa268');
  const tips = new T.Color(beach ? '#dba799' : '#c9c088');
  const blade = new T.Color(), color = new T.Color();
  function point(x, y, z, nx, nz, weight, phase, c) {
    positions.push(x, y, z); normals.push(nx, 0.83, nz);
    winds.push(weight, phase); rgb(colors, c);
  }
  const attempts = beach ? 2300 : 26000;
  for (let j = 0; j < attempts; j++) {
    const x = (next() - 0.5) * (beach ? 58 : 20.5);
    const z = (next() - 0.5) * (beach ? 31 : 17.4) + (beach ? 7 : 0.14);
    const d = distance(x, z);
    const coverage = beach
      ? T.MathUtils.smoothstep(d, 3.7, 10) * T.MathUtils.smoothstep(Math.abs(x), 2.0, 6.5) * 0.36
      : garden(x, z, d) * 0.95;
    if (d < 0.45 || next() > coverage) continue;
    const bunch = 0.72 + next() ** 1.5 * 0.86;
    const faded = next() ** 1.7;
    const count = 5 + Math.floor(next() * 6);
    for (let k = 0; k < count; k++) {
      const angle = next() * tau, spread = next() * 0.13;
      const px = x + Math.cos(angle) * spread, pz = z + Math.sin(angle) * spread;
      const y = ground(px, pz) - 0.016;
      const tall = (beach ? 0.13 + next() * 0.20 : 0.17 + next() * 0.27) * bunch;
      const dx = (Math.cos(angle) * 0.71 - 0.32) * tall;
      const dz = Math.sin(angle) * tall * 0.62;
      const width = 0.0065 + next() * 0.012;
      const nx = Math.sin(angle), nz = -Math.cos(angle);
      const ex = nx * width, ez = nz * width;
      const phase = next() * tau;
      blade.copy(green).lerp(straw, Math.min(0.96, faded * 0.78 + next() * 0.25));
      const a = positions.length / 3;
      color.copy(shadow).lerp(blade, 0.32 + next() * 0.17);
      point(px - ex, y, pz - ez, nx * 0.26, nz * 0.26, 0, phase, color);
      point(px + ex, y, pz + ez, nx * 0.26, nz * 0.26, 0, phase, color);
      point(px + dx * 0.34 - ex * 0.57, y + tall * 0.65, pz + dz * 0.34 - ez * 0.57,
        nx * 0.39, nz * 0.39, tall * 0.07, phase, blade);
      point(px + dx * 0.34 + ex * 0.57, y + tall * 0.65, pz + dz * 0.34 + ez * 0.57,
        nx * 0.39, nz * 0.39, tall * 0.07, phase, blade);
      color.copy(blade).lerp(tips, 0.28 + next() * 0.37);
      point(px + dx, y + tall * (0.86 + next() * 0.17), pz + dz,
        nx * 0.27, nz * 0.27, tall * 0.24, phase, color);
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3, a + 2, a + 3, a + 4);
    }
    // 部分草丛长出有分叉和籽粒的花穗，在落日下形成细小亮边。
    if (next() < (beach ? 0.36 : 0.23)) {
      const y = ground(x, z), h = (0.34 + next() * 0.33) * bunch;
      const dx = -h * (0.28 + next() * 0.32), dz = (next() - 0.5) * h * 0.32;
      const phase = next() * tau;
      const a = positions.length / 3;
      point(x - 0.010, y, z, 0.18, 0.22, 0, phase, shadow);
      point(x + 0.010, y, z, 0.18, 0.22, 0, phase, shadow);
      point(x + dx * 0.54 - 0.006, y + h * 0.76, z + dz * 0.54, 0.18, 0.22, h * 0.13, phase, straw);
      point(x + dx * 0.54 + 0.006, y + h * 0.76, z + dz * 0.54, 0.18, 0.22, h * 0.13, phase, straw);
      point(x + dx, y + h, z + dz, 0.18, 0.22, h * 0.23, phase, tips);
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3, a + 2, a + 3, a + 4);
      for (let m = 0; m < 6; m++) {
        const t = (m + 0.6) / 6;
        const xx = x + dx * mix(0.54, 1.0, t), zz = z + dz * mix(0.54, 1, t);
        const yy = y + h * mix(0.76, 1, t), side = m % 2 ? 1 : -1;
        const b = positions.length / 3, w = h * mix(0.068, 0.036, t) * side;
        const weight = h * mix(0.13, 0.23, t);
        point(xx, yy, zz, 0.2, 0.2, weight, phase, straw);
        point(xx + w, yy + h * 0.038, zz + w * 0.3, 0.2, 0.2, weight, phase, tips);
        point(xx + w * 1.15, yy + h * 0.086, zz + w * 0.35, 0.2, 0.2, weight, phase, tips);
        indices.push(b, b + 1, b + 2);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute('wind', new T.Float32BufferAttribute(winds, 2));
  geo.setIndex(indices);
  const meadow = new T.Mesh(geo, plantMaterial(clock));
  meadow.name = '随风伏动的滨草与花穗';
  meadow.receiveShadow = true;
  scene.add(meadow);
}

// 在内存里逐束绘制针叶，镂空的末梢在近看、剪影和投影中都保留。
function sprigTexture() {
  const size = 128, data = new Uint8Array(size * size * 4);
  const next = seeded(87123);
  function stroke(x0, y0, x1, y1, radius, light) {
    const dx = x1 - x0, dy = y1 - y0, len = dx * dx + dy * dy || 1;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + radius + 1));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const along = T.MathUtils.clamp(((x - x0) * dx + (y - y0) * dy) / len, 0, 1);
        const length = Math.hypot(x - x0 - along * dx, y - y0 - along * dy);
        const cover = T.MathUtils.clamp(radius * (1 - 0.34 * along) + 0.71 - length, 0, 1);
        if (cover <= 0) continue;
        const i = (y * size + x) * 4;
        const alpha = data[i + 3] / 255;
        data[i] = data[i + 1] = data[i + 2] = Math.round(mix(data[i] || light, light, cover));
        data[i + 3] = Math.round(255 * (alpha + cover * (1 - alpha)));
      }
    }
  }
  stroke(64, 3, 62, 47, 2.4, 165);
  stroke(62, 47, 71, 83, 1.9, 179);
  stroke(71, 83, 67, 116, 1.3, 192);
  for (let k = 0; k < 17; k++) {
    const t = k / 17, y = 14 + 96 * t;
    const stemX = y < 47 ? 63 : y < 83 ? 62 + (y - 47) * 0.25 : 71 - (y - 83) * 0.12;
    const side = k % 2 ? 1 : -1;
    const reach = (24 * (1 - t) + 3) * (0.83 + next() * 0.37);
    const outX = stemX + reach * side, outY = y + 6 + 11 * next();
    stroke(stemX, y, outX, outY, 1.4, 167 + 27 * next());
    for (let n = 0; n < 13; n++) {
      const u = 0.20 + next() * 0.82;
      const sx = mix(stemX, outX, u), sy = mix(y, outY, u);
      const angle = 0.12 + next() * 2.04;
      const length = (11 + 19 * next()) * (1.0 - 0.46 * t);
      stroke(sx, sy, sx + side * Math.cos(angle) * length, sy + Math.sin(angle) * length,
        0.85 + next() * 0.85, 172 + 73 * next());
    }
  }
  const tex = new T.DataTexture(data, size, size);
  tex.colorSpace = T.SRGBColorSpace;
  tex.magFilter = T.LinearFilter; tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}

function woodColorMaterial(noise) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.bark = { value: noise };
    shader.vertexShader = 'varying vec3 vBark;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvBark = position;');
    shader.fragmentShader = 'uniform sampler2D bark; varying vec3 vBark;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec2 uv = vec2(vBark.x * 1.15 + vBark.z * 0.68, vBark.y * 0.23);
        vec3 ridge = texture2D(bark, uv).rgb;
        diffuseColor.rgb *= 0.69 + 0.55 * ridge.r + 0.13 * texture2D(bark, uv * 3.83 + ridge.rg * 0.16).g;
      `);
  };
  return mat;
}

const limbs = [
  [[0.29,1.26,0.02],[-0.03,1.45,0.25],[-0.52,1.43,0.49],[-1.09,1.39,0.55],[-1.68,1.65,0.60]],
  [[0.23,1.48,-0.01],[0.60,1.68,-0.18],[1.06,1.74,-0.39],[1.24,1.98,-0.53]],
  [[0.0,2.14,0.06],[-0.44,2.17,-0.20],[-1.16,2.11,-0.41],[-1.85,2.12,-0.41],[-2.13,2.29,-0.55]],
  [[-0.19,2.30,0.08],[-0.44,2.35,0.55],[-0.90,2.42,1.02],[-1.19,2.54,1.30]],
  [[-0.49,2.52,0.08],[-0.31,2.70,-0.42],[0.25,2.86,-0.65],[0.50,3.04,-0.62]],
  [[-0.70,2.74,0.09],[-1.07,2.63,-0.29],[-1.63,2.71,-0.39],[-2.13,2.78,-0.37],[-2.49,2.96,-0.49]],
  [[-1.09,2.92,0.08],[-1.37,3.04,0.49],[-1.85,3.08,0.77],[-2.19,3.25,0.78]],
  [[-1.31,3.02,0.08],[-1.60,3.12,-0.19],[-2.03,3.22,-0.31],[-2.37,3.45,-0.40]],
];

export function addWood(scene, beach, ground, noise, clock, solids) {
  const next = seeded(beach ? 9127 : 347208);
  const barkP = [], barkC = [], barkI = [];
  const needles = { p: [], c: [], n: [], uv: [], wind: [], i: [] };
  const black = new T.Color(beach ? '#806761' : '#443f3d');
  const bark = new T.Color(beach ? '#b69a86' : '#837467');
  const green = new T.Color('#284a46'), warm = new T.Color('#799377');
  const c = new T.Color();
  const at = new T.Vector3(), tan = new T.Vector3(), u = new T.Vector3(), v = new T.Vector3();
  function branch(points, rootRadius, endRadius, sides, segments) {
    const curve = new T.CatmullRomCurve3(points);
    const offset = barkP.length / 3, phase = next() * tau;
    for (let k = 0; k <= segments; k++) {
      const t = k / segments;
      curve.getPoint(t, at); curve.getTangent(t, tan);
      u.set(tan.y, -tan.x, 0);
      if (u.lengthSq() < 0.001) u.set(1, 0, 0);
      u.normalize(); v.crossVectors(tan, u).normalize();
      for (let j = 0; j < sides; j++) {
        const a = tau * j / sides;
        const ridge = 0.055 * Math.sin(a * 3 + phase + t * 2.1) + 0.03 * Math.sin(a * 5 - phase);
        const radius = mix(rootRadius, endRadius, t ** 0.82) * (1 + ridge);
        const dx = Math.cos(a) * radius, dz = Math.sin(a) * radius;
        barkP.push(at.x + dx * u.x + dz * v.x, at.y + dx * u.y + dz * v.y, at.z + dx * u.z + dz * v.z);
        c.copy(black).lerp(bark, 0.22 + 0.22 * Math.sin(a * 3.0 + t * 3.3 + phase)
          + 0.26 * (0.5 + 0.5 * Math.cos(a - 0.7)) + t * 0.13);
        rgb(barkC, c);
        if (k < segments) {
          const i = offset + k * sides + j, b = offset + k * sides + (j + 1) % sides;
          barkI.push(i, b, i + sides, b, b + sides, i + sides);
        }
      }
    }
    return curve;
  }
  function sprig(root, up, width, phase, shine) {
    const index = needles.p.length / 3;
    const angle = next() * tau;
    const wx = Math.cos(angle) * width * 0.5, wz = Math.sin(angle) * width * 0.5;
    const wy = (next() - 0.5) * width * 0.14;
    for (const [side, top] of [[-1,0],[1,0],[-1,1],[1,1]]) {
      needles.p.push(root.x + wx * side + up.x * top, root.y + wy * side + up.y * top,
        root.z + wz * side + up.z * top);
      needles.uv.push((side + 1) * 0.5, top);
      needles.n.push(0.32 * Math.sin(angle), 0.84, -0.32 * Math.cos(angle));
      c.copy(green).lerp(warm, T.MathUtils.clamp(shine + top * 0.19, 0, 0.87));
      rgb(needles.c, c);
      needles.wind.push(0.012 + top * up.length() * 0.095, phase);
    }
    needles.i.push(index, index + 1, index + 2, index + 2, index + 1, index + 3);
  }
  function pine(x, z, scale, turn) {
    const ca = Math.cos(turn), sa = Math.sin(turn), baseY = ground(x, z) - 0.055;
    const world = ([a, b, d]) => V(x + (ca * a - sa * d) * scale, baseY + b * scale,
      z + (sa * a + ca * d) * scale);
    const trunk = [[0,-0.03,0],[0.13,0.47,0.03],[0.34,1.12,0.00],[0.25,1.60,-0.05],
      [-0.03,2.18,0.06],[-0.48,2.54,0.10],[-0.87,2.83,0.07],[-1.36,3.03,0.08],
      [-1.69,3.24,0.15],[-2.13,3.35,0.14]];
    branch(trunk.map(world), 0.243 * scale, 0.018 * scale, 12, 27);
    solids.push({ x, z, rx: 0.29 * scale, rz: 0.25 * scale, ca, sa });
    for (let i = 0; i < 8; i++) {
      const a = tau * (i + next() * 0.40) / 8;
      const r = 0.67 + next() * 0.64;
      const end = world([Math.cos(a) * r, 0, Math.sin(a) * r]);
      end.y = ground(end.x, end.z) - 0.043;
      const mid = world([Math.cos(a) * r * 0.53, 0.05 + next() * 0.07, Math.sin(a) * r * 0.56]);
      branch([world([0.04, 0.39, 0]), mid, end], scale * 0.105, 0.012, 7, 7);
    }
    for (const [index, limb] of limbs.entries()) {
      const path = branch(limb.map(world), scale * (index < 3 ? 0.101 : 0.075),
        scale * 0.012, 8, 13);
      const shoots = index < 3 ? 11 : 9;
      for (let i = 0; i < shoots; i++) {
        const frac = 0.27 + 0.70 * (i + next() * 0.5) / shoots;
        const p = path.getPoint(frac);
        const f = path.getTangent(frac);
        const side = i % 2 ? 1 : -1;
        const span = (0.45 + next() * 0.34) * (0.75 + 0.25 * Math.sin(frac * Math.PI));
        const delta = V((f.x * 0.19 - f.z * span * side - 0.055) * scale,
          (0.12 + next() * 0.27) * scale, (f.z * 0.22 + f.x * span * side) * scale);
        const end = p.clone().add(delta);
        const elbow = p.clone().addScaledVector(delta, 0.54);
        elbow.y -= scale * 0.065;
        branch([p, elbow, end], 0.029 * scale, 0.006 * scale, 5, 5);
        const phase = next() * tau;
        const sprays = 14 + Math.floor(next() * 9);
        for (let k = 0; k < sprays; k++) {
          const a = next() * tau, r = Math.sqrt(next()) * (0.26 + 0.09 * Math.sin(frac * Math.PI));
          const h = Math.sqrt(Math.max(0, 1 - (r / 0.37) ** 2));
          const ox = Math.cos(a) * r, oz = Math.sin(a) * r * 0.71;
          const root = end.clone().add(V((ox - 0.08) * scale,
            ((next() - 0.5) * 0.10 + h * 0.072 - 0.046) * scale, oz * scale));
          const direction = V((0.92 * ox - 0.13) * scale,
            (0.115 + next() * 0.15 + 0.09 * h) * scale, oz * scale);
          sprig(root, direction, (0.27 + next() * 0.20) * scale, phase + k * 0.62,
            0.12 + h * 0.25 + next() * 0.25);
        }
      }
    }
  }
  function driftwood(x, z, scale, turn) {
    const ca = Math.cos(turn), sa = Math.sin(turn);
    const world = ([a, h, b]) => {
      const xx = x + (a * ca - b * sa) * scale, zz = z + (a * sa + b * ca) * scale;
      return V(xx, ground(xx, zz) + h * scale, zz);
    };
    branch([[-1,0.02,0.12],[-0.40,0.12,0.02],[0,0.13,-0.11],[0.56,0.07,-0.16],[1.1,0.02,0.08]].map(world),
      scale * 0.076, scale * 0.026, 7, 12);
    branch([[-0.12,0.10,-0.10],[0.21,0.27,0.01],[0.41,0.41,0.08]].map(world), 0.043 * scale, 0.012 * scale, 6, 6);
    branch([[0.32,0.10,-0.15],[0.59,0.16,-0.37],[0.85,0.16,-0.49]].map(world), 0.031 * scale, 0.006 * scale, 5, 5);
  }
  if (beach) {
    driftwood(-3.4, 1.5, 0.91, 0.49);
    driftwood(5.55, -1.92, 0.74, -0.17);
    driftwood(-11.4, -6.6, 1.2, 0.5);
    driftwood(12.7, 1.04, 0.80, -0.29);
  } else {
    pine(-4.30, -0.62, 1.18, -0.25);
    pine(6.9, 3.67, 0.57, 2.64);
    driftwood(3.14, -5.55, 0.46, 0.52);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(barkP, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(barkC, 3));
  geo.setIndex(barkI); geo.computeVertexNormals();
  const wood = new T.Mesh(geo, woodColorMaterial(noise));
  wood.name = '树干、枝条和漂流木';
  wood.castShadow = wood.receiveShadow = true;
  scene.add(wood);
  if (needles.i.length) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(needles.p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(needles.n, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(needles.c, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(needles.uv, 2));
    g.setAttribute('wind', new T.Float32BufferAttribute(needles.wind, 2));
    g.setIndex(needles.i);
    const tex = sprigTexture();
    const leafMat = plantMaterial(clock, tex);
    const canopy = new T.Mesh(g, leafMat);
    canopy.name = '海松针叶';
    canopy.castShadow = canopy.receiveShadow = true;
    scene.add(canopy);
  }
  return wood;
}
