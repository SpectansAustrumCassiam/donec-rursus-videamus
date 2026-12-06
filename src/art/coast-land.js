import * as T from 'three';
import { seeded } from './coast-atmosphere.js';

const clamp = T.MathUtils.clamp;
const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b);
const tau = Math.PI * 2;

function islandRadius(a) {
  return 1 + 0.087 * Math.sin(3 * a + 0.44) + 0.049 * Math.cos(5 * a - 0.81)
    + 0.039 * Math.sin(7 * a + 1.4);
}

export function islandDistance(x, z) {
  const u = (x + 0.22) / 9.85, v = (z - 0.16) / 8.64;
  return (islandRadius(Math.atan2(v, u)) - Math.hypot(u, v)) * 9;
}

export const islandShader = /* glsl */ `
  float coastline(vec2 point) {
    vec2 p = (point - vec2(-0.22, 0.16)) / vec2(9.85, 8.64);
    float a = atan(p.y, p.x);
    return (1.0 + 0.087 * sin(3.0 * a + 0.44) + 0.049 * cos(5.0 * a - 0.81)
      + 0.039 * sin(7.0 * a + 1.40) - length(p)) * 9.0;
  }
`;

export function islandGround(x, z) {
  const d = islandDistance(x, z);
  if (d < 0) return Math.max(-2.0, d * 0.23);
  const dunes = 0.17 * Math.sin(x * 0.43 + z * 0.29) + 0.105 * Math.sin(z * 0.63 - x * 0.42)
    + 0.34 * Math.exp(-((x + 4.8) ** 2 / 11 + (z + 1.8) ** 2 / 16));
  return 0.122 * d + 0.28 * smooth(0.7, 3.8, d) + smooth(0.7, 3.4, d) * dunes;
}

function shoreZ(x) {
  return -6.00 + 0.29 * x + 0.79 * Math.sin(x * 0.24 + 0.4) + 0.22 * Math.cos(x * 0.60);
}

export const beachDistance = (x, z) => (z - shoreZ(x)) * 0.952;

export const beachShader = /* glsl */ `
  float coastline(vec2 p) {
    float shoreZ = -6.0 + 0.29 * p.x + 0.79 * sin(p.x * 0.24 + 0.4) + 0.22 * cos(p.x * 0.60);
    return (p.y - shoreZ) * 0.952;
  }
`;

export function beachGround(x, z) {
  const d = beachDistance(x, z);
  if (d < 0) return Math.max(-1.5, d * 0.16);
  const dune = (0.42 + 0.30 * Math.sin(0.23 * x + 0.15 * z) + 0.19 * Math.cos(z * 0.42 - x * 0.26))
    * (smooth(8, 20, d) + smooth(16, 37, d) * 0.85);
  return 0.106 * Math.min(d, 12) + 0.032 * Math.max(0, d - 12) + dune
    + smooth(0.4, 4.2, d) * (0.070 * Math.sin(x * 0.61 + z * 0.31) + 0.035 * Math.cos(z * 0.68));
}

function garden(x, z, d) {
  const footpath = Math.abs(x - 0.28 * Math.sin(z * 0.73) - 0.15);
  return smooth(0.5, 2.2, d) * (0.62 + 0.38 * smooth(0.2, 1.2, footpath))
    * (0.78 + 0.20 * Math.sin(x * 1.03 - z * 0.82) * Math.sin(z * 0.51 + x * 0.38));
}
export { garden };

function terrainPaint(beach) {
  const hexes = beach
    ? ['#572739', '#9f344a', '#7d233e', '#893248', '#78203b', '#a94351']
    : ['#8f8676', '#9a9a6c', '#7f8a5c', '#4d6b4c', '#7c8a58', '#d6b98b'];
  return hexes.map((hex) => new T.Color(hex));
}

function sandMaterial(noise, clock, theme, beach) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: noise };
    shader.uniforms.tideClock = clock;
    shader.uniforms.lightRay = { value: theme.sun };
    shader.uniforms.wetGlint = { value: new T.Color(beach ? '#f3a098' : '#fce0ad') };
    shader.vertexShader = 'attribute float margin; varying float vMargin; varying vec3 vLand;\n'
      + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvLand = position; vMargin = margin;');
    shader.fragmentShader = 'uniform sampler2D grain; uniform float tideClock; uniform vec3 lightRay, wetGlint; varying float vMargin; varying vec3 vLand;\n'
      + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec2 p = vLand.xz;
        vec3 stone = texture2D(grain, p * 0.098).rgb;
        vec3 grit = texture2D(grain, p * 0.73).rgb;
        float grainValue = texture2D(grain, p * 0.36 + stone.rg * 0.082).b;
        float curl = texture2D(grain, p * 0.24).g;
        float wind = (p.y * 0.74 - p.x * 0.33) * 27.0 + 15.0 * stone.r + 4.1 * curl;
        float ripple = cos(wind) * (1.0 - smoothstep(0.42, 2.90, fwidth(wind)));
        float wet = (1.0 - smoothstep(0.24, 1.63 + 0.41 * stone.g, vMargin));
        float wash = 0.47 + 0.25 * sin(tideClock * 0.58 + p.x * 0.30 - p.y * 0.16 + stone.g);
        float wetEdge = smoothstep(-0.06, 0.07, vMargin - wash - (curl - 0.5) * 0.59);
        diffuseColor.rgb *= (0.87 + 0.14 * stone.r + 0.10 * grit.r
          + (grainValue - 0.5) * 0.17 + ripple * 0.036) * mix(0.82, 1.0, wetEdge);
      `).replace('#include <opaque_fragment>', /* glsl */ `
        vec3 angle = normalize(cameraPosition - vLand);
        float alignSea = max(dot(normalize(-angle.xz), normalize(lightRay.xz)), 0.0);
        float gleam = wet * (0.026 + 0.19 * pow(alignSea, 18.0))
          * (0.37 + 0.63 * smoothstep(0.34, 0.67, stone.g + ripple * 0.09));
        outgoingLight = mix(outgoingLight, wetGlint, gleam);
        #include <opaque_fragment>
      `);
  };
  return material;
}

export function addTerrain(scene, beach, ground, distance, noise, clock, theme) {
  const palette = terrainPaint(beach);
  const color = new T.Color(), accent = new T.Color();
  const nx = beach ? 180 : 112, nz = beach ? 82 : 112;
  const positions = [], colors = [], margins = [], indices = [];
  for (let j = 0; j <= nz; j++) {
    const v = j / nz;
    for (let i = 0; i <= nx; i++) {
      const t = 2 * i / nx - 1;
      const x = beach ? t * 38 + Math.sign(t) * 187 * t ** 4 : t * 14;
      const z = beach ? shoreZ(x) - 2.8 + v * 15 + v ** 3 * 64 : (v * 2 - 1) * 13;
      const d = distance(x, z);
      const patch = 0.5 + 0.21 * Math.sin(x * 0.96 + z * 0.36)
        + 0.15 * Math.sin(z * 1.39 - x * 0.32) + 0.13 * Math.sin(x * 2.29 + z * 2.61);
      color.copy(palette[0]).lerp(palette[1], smooth(-0.20, 1.65, d));
      if (beach) {
        color.lerp(palette[2], 0.24 + 0.39 * patch);
        color.lerp(palette[5], smooth(3, 13, d) * (0.14 + 0.16 * patch));
      } else {
        accent.copy(palette[3]).lerp(palette[4], patch);
        color.lerp(palette[2], 0.12 + patch * 0.19);
        color.lerp(accent, garden(x, z, d));
      }
      positions.push(x, ground(x, z), z);
      colors.push(color.r, color.g, color.b);
      margins.push(d);
      if (i < nx && j < nz) {
        const a = j * (nx + 1) + i, b = a + nx + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute('margin', new T.Float32BufferAttribute(margins, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, sandMaterial(noise, clock, theme, beach));
  mesh.receiveShadow = true;
  mesh.name = beach ? '铁红色海滩' : '起伏的沙丘';
  scene.add(mesh);
  return mesh;
}

const islandReefs = [
  [-4.55,-1.75,2.1,0.98,1.25], [-6.4,-2.6,1.38,0.65,0.94],
  [4.55,-2.8,1.48,0.65,1.04], [7.4,-3.95,1.48,0.85,1.12],
  [6.95,3.8,1.55,0.89,0.97], [-5.75,3.0,1.43,0.63,1.13],
  [-3.45,7.6,1.08,0.45,0.87], [2.7,7.08,0.85,0.4,0.72],
  [-4.82,-7.1,1.42,0.58,0.92], [-7.9,-8.65,1.72,1.20,1.32],
  [5.24,-10.2,1.04,0.56,0.86], [10.3,-7.9,1.48,0.98,0.95],
  [-19.4,-20.6,2.31,1.66,1.68], [-23.4,-22.1,2.6,2.48,1.95],
  [20,-26.2,2.51,1.23,1.62], [24.6,-27.5,3.1,2.21,1.98],
  [-13.2,14.5,2.25,1.15,1.72], [17.6,15.2,1.7,1.38,1.58],
];

const beachReefs = [
  [-4.48,-3.25,1.52,0.82,1.07], [-6.06,-4.08,1.30,0.74,0.95],
  [4.64,1.51,1.04,0.48,0.65], [7.66,-0.86,1.41,0.91,1.14],
  [-10.8,-6.6,2.47,1.32,1.33], [-13.8,-8.5,1.60,1.05,1.16],
  [-5.6,-8.8,1.60,0.97,1.05], [9.8,-7.4,1.65,1.23,1.04],
  [12,-8.0,1.14,0.74,0.93], [16.5,-13.8,2.56,1.62,1.71],
  [-16.6,-21.0,2.5,2.46,1.44], [-20.7,-24.3,3.13,3.66,2.0],
  [23.1,-18.4,2.95,2.40,1.8], [26.5,-20.5,2.23,1.86,1.43],
  [-20,5.3,2.25,1.32,1.48], [18.4,11.2,1.9,1.04,1.06],
];

// 水线沿礁石外缘起落，碎沫和大海共用波高，石头的底部落在水里。
export function addReefFoam(scene, beach, distance, noise, clock, color) {
  const positions = [], uv = [], indices = [];
  for (const [x,z,rx,,rz] of beach ? beachReefs : islandReefs) {
    if (distance(x,z) > -.4) continue;
    const offset = positions.length / 3;
    for (const [u,v] of [[-1,-1],[-1,1],[1,1],[1,-1]]) {
      positions.push(x + u*(rx*1.57+.23),0,z + v*(rz*1.64+.21));
      uv.push(u,v);
    }
    for (const i of [0,1,2,0,2,3]) indices.push(offset+i);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  const mat = new T.ShaderMaterial({
    uniforms:{time:clock, brush:{value:noise}, foam:{value:new T.Color(color)}},
    transparent:true, depthWrite:false,
    vertexShader:`uniform float time; varying vec2 region; varying vec2 place;
      void main(){
        region=uv; place=position.xz; vec3 p=position;
        float nearWave=1.-smoothstep(25.,125.,distance(p.xz,cameraPosition.xz));
        p.y=.023+nearWave*(.05*sin(p.z*.68+p.x*.19-time*.82)+.026*sin(p.z*1.25-p.x*.52+time*1.01));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`varying vec2 region; varying vec2 place; uniform sampler2D brush; uniform float time; uniform vec3 foam;
      void main(){
        float noise=texture2D(brush,place*.27+vec2(.002,-.014)*time).g;
        float fine=texture2D(brush,place*vec2(.71,1.59)+time*.015).r;
        float radius=length(region)+.17*(noise-.5)+.035*sin(time*.8+place.x*.5);
        float band=1.-smoothstep(.008,.131,abs(radius-.70));
        float froth=band*smoothstep(.31,.65,fine+.08*sin(place.y*6.+noise*8.));
        gl_FragColor=vec4(foam,.55*froth);
        #include <colorspace_fragment>
      }`,
  });
  const froth = new T.Mesh(geo,mat);
  froth.name = '绕礁碎沫';
  scene.add(froth);
}

function rockMaterial(noise, beach) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.76 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.mineral = { value: noise };
    shader.vertexShader = 'varying vec3 vRock;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvRock = position;');
    shader.fragmentShader = 'uniform sampler2D mineral; varying vec3 vRock;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
      #include <color_fragment>
      vec2 strata = vec2(vRock.x * 0.42 + vRock.z * 0.26, vRock.y * 0.83 - vRock.z * 0.10);
      vec3 pat = texture2D(mineral, strata * 0.65).rgb;
      float band = 25.0 * (vRock.y - vRock.x * 0.095 + vRock.z * 0.16) + pat.r * 17.0 + 1.1*sin(vRock.x*1.9 + pat.g);
      float fissure = smoothstep(0.66, 0.95, sin(band)) * (1.0 - smoothstep(0.36, 2.4, fwidth(band)));
      float flecks = texture2D(mineral, strata * 1.74 + pat.rg * 0.035).b;
      diffuseColor.rgb *= (0.79 + 0.47 * pat.g + (flecks - 0.5) * 0.20) * (1.0 - fissure * 0.255);
    `);
  };
  material.name = beach ? '暗红玄武岩' : '风化页岩';
  return material;
}

export function addRocks(scene, beach, ground, distance, noise, solids) {
  const next = seeded(beach ? 187442 : 98334);
  const positions = [], colors = [], indices = [];
  const shade = new T.Color(), hue = new T.Color();
  const base = new T.Color(beach ? '#493b4a' : '#575d61');
  const mid = new T.Color(beach ? '#715463' : '#898b85');
  const crown = new T.Color(beach ? '#9a6972' : '#b8ab8c');
  function rock(x, z, width, height, depth, baseY, collide) {
    const sides = width > 0.46 ? 11 : 7;
    const turn = next() * tau;
    const ca = Math.cos(turn), sa = Math.sin(turn);
    const seed = next() * tau;
    const tiltX = (next() - 0.36) * 0.36, tiltZ = (next() - 0.5) * 0.34;
    const vertices = positions.length / 3;
    hue.copy(base).lerp(mid, next() * 0.42);
    const facets = Array.from({ length: sides }, (_, j) => {
      const a = tau * (j + (next() - 0.5) * 0.28) / sides;
      const rad = 1 + 0.13 * Math.sin(3 * a + seed) + 0.09 * Math.sin(5 * a - seed) + (next() - 0.5) * 0.14;
      return [Math.cos(a) * rad, Math.sin(a) * rad, next() - 0.5];
    });
    const rings = width > 0.46
      ? [[0,0.71],[0.18,0.94],[0.40,1],[0.51,0.89],[0.57,0.96],[0.82,0.76],[0.97,0.46]]
      : [[0,0.70],[0.42,1],[0.84,0.69],[1,0.24]];
    for (let k = 0; k < rings.length; k++) {
      const [level, radius] = rings[k];
      for (let j = 0; j < sides; j++) {
        const [fx, fz, bump] = facets[j];
        const dx = fx * width * radius + height * level * tiltX;
        const dz = fz * depth * radius + height * level * tiltZ;
        const top = level * height + (fx * 0.13 - fz * 0.10 + bump * 0.15) * height
          * Math.sin(0.77 + level * 1.55);
        positions.push(x + dx * ca - dz * sa, baseY + top, z + dx * sa + dz * ca);
        shade.copy(hue).lerp(mid, 0.12 + level * 0.41)
          .lerp(crown, smooth(0.48, 1, level) * (0.26 + 0.23 * bump))
          .multiplyScalar(0.84 + 0.17 * level + bump * 0.12 + (next() - 0.5) * 0.07);
        colors.push(shade.r, shade.g, shade.b);
        if (k < rings.length - 1) {
          const a = vertices + k * sides + j, b = vertices + k * sides + (j + 1) % sides;
          indices.push(a, a + sides, b, a + sides, b + sides, b);
        }
      }
    }
    const cap = positions.length / 3;
    positions.push(x + height * tiltX * ca, baseY + height * 1.055, z + height * tiltZ * ca);
    shade.copy(mid).lerp(crown, 0.48);
    colors.push(shade.r, shade.g, shade.b);
    const last = cap - sides;
    for (let j = 0; j < sides; j++) indices.push(cap, last + (j + 1) % sides, last + j);
    if (collide) solids.push({ x, z, rx: width * 0.84, rz: depth * 0.84, ca, sa });
  }
  for (const [x, z, sx, sy, sz] of beach ? beachReefs : islandReefs) {
    const d = distance(x, z);
    const footing = Math.max(-0.24, ground(x, z) - sy * 0.19);
    rock(x, z, sx, sy, sz, footing, d > 0.15);
    const count = 4 + Math.floor(next() * 5);
    for (let j = 0; j < count; j++) {
      const angle = next() * tau, range = sx * (0.53 + next() * 0.98);
      const xx = x + Math.cos(angle) * range, zz = z + Math.sin(angle) * range * 0.66;
      const scale = sx * (0.12 + next() ** 2 * 0.42);
      rock(xx, zz, scale, scale * (0.37 + next() * 0.4), scale * (0.52 + next() * 0.37),
        Math.max(-0.17, ground(xx, zz) - 0.048), scale > 0.58 && distance(xx, zz) > 0.25);
    }
  }
  // 涨潮线以上成串的小砾石给海滩留下尺度，也把沙与礁连接起来。
  const count = beach ? 205 : 270;
  for (let i = 0; i < count; i++) {
    let x, z;
    if (beach) {
      x = (next() - 0.5) * 64;
      z = shoreZ(x) + 0.35 + next() ** 1.6 * 6.5 + 0.47 * Math.sin(x * 1.4);
    } else {
      const a = next() * tau, r = islandRadius(a) * (0.73 + next() * 0.25);
      x = r * Math.cos(a) * 9.85 - 0.22; z = r * Math.sin(a) * 8.64 + 0.16;
    }
    const radius = 0.026 + next() ** 2.6 * 0.128;
    rock(x, z, radius, radius * (0.35 + next() * 0.48), radius * (0.55 + next() * 0.32),
      ground(x, z) - 0.012, false);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices); geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, rockMaterial(noise, beach));
  mesh.name = '层叠礁石与散砾';
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function constrainLand(position, beach, solids) {
  if (beach) {
    position.x = clamp(position.x, -26, 27);
    position.z = clamp(position.z, shoreZ(position.x) + 0.12, 18.6);
  } else {
    const u = (position.x + 0.22) / 9.85, v = (position.z - 0.16) / 8.64;
    const length = Math.hypot(u, v);
    const limit = islandRadius(Math.atan2(v, u)) - 0.024;
    if (length > limit) {
      position.x = u / length * limit * 9.85 - 0.22;
      position.z = v / length * limit * 8.64 + 0.16;
    }
  }
  for (const { x, z, rx, rz, ca, sa } of solids) {
    const dx = position.x - x, dz = position.z - z;
    const ax = (dx * ca + dz * sa) / (rx + 0.14), az = (-dx * sa + dz * ca) / (rz + 0.14);
    const r = Math.hypot(ax, az);
    if (r < 1) {
      const nx = (r > 0.0001 ? ax / r : 1) * (rx + 0.14);
      const nz = (r > 0.0001 ? az / r : 0) * (rz + 0.14);
      position.x = x + nx * ca - nz * sa;
      position.z = z + nx * sa + nz * ca;
    }
  }
}
