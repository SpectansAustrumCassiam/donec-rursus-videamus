import * as T from 'three';
import { seeded } from './coast-atmosphere.js';
import { crimsonSwash } from './crimson-swash.js';
import { createCrimsonPawprints, crimsonPawprintRelief } from './crimson-pawprints.js';

const tileMeters = 4.8;

// Ocean Drive, src/world/beach.js and surf.js: baked relief, wet-sand shading
// and directional shading for shallow ground dents. MIT, see licenses.
function periodicNoise(size, cells, next) {
  const lattice = Float32Array.from({ length: cells * cells }, next);
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = y / size * cells;
    const y0 = Math.floor(fy);
    const dy = fy - y0;
    const sy = dy * dy * (3 - 2 * dy);
    const top = y0 * cells;
    const bottom = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const fx = x / size * cells;
      const x0 = Math.floor(fx);
      const dx = fx - x0;
      const sx = dx * dx * (3 - 2 * dx);
      const x1 = (x0 + 1) % cells;
      const a = T.MathUtils.lerp(lattice[top + x0], lattice[top + x1], sx);
      const b = T.MathUtils.lerp(lattice[bottom + x0], lattice[bottom + x1], sx);
      values[y * size + x] = T.MathUtils.lerp(a, b, sy);
    }
  }
  return values;
}

function bakeSandDetail(sun) {
  const size = 512;
  const step = tileMeters / size;
  const next = seeded(5150);
  const relief = new Float32Array(size * size);
  for (const [cells, amplitude] of [[6, .014], [14, .007], [32, .0035], [80, .0015], [230, .0012]]) {
    const noise = periodicNoise(size, cells, next);
    for (let i = 0; i < relief.length; i++) relief[i] += (noise[i] - .5) * 2 * amplitude;
  }

  const grain = periodicNoise(size, 46, next);
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => relief[((y + size) % size) * size + (x + size) % size];
  const sunSpan = Math.hypot(sun.x, sun.z) || 1;
  const dx = 2 * sun.x / sunSpan;
  const dz = 2 * sun.z / sunSpan;
  const rayRise = 2 * step * Math.max(.055, sun.y / sunSpan);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      const offset = index * 4;
      const slopeX = (at(x + 1, y) - at(x - 1, y)) / (2 * step);
      const slopeZ = (at(x, y + 1) - at(x, y - 1)) / (2 * step);
      let occlusion = 0;
      for (let s = 1; s <= 8; s++) {
        const height = at(Math.round(x + dx * s), Math.round(y + dz * s));
        occlusion = Math.max(occlusion, height - (relief[index] + rayRise * s + .0004));
      }
      data[offset] = Math.round(128 + 127 * T.MathUtils.clamp(slopeX, -1, 1));
      data[offset + 1] = Math.round(128 + 127 * T.MathUtils.clamp(slopeZ, -1, 1));
      data[offset + 2] = Math.round(255 * (1 - T.MathUtils.smoothstep(occlusion, 0, .004)));
      data[offset + 3] = Math.round(255 * (.5 + (grain[index] - .5) * .34 + (next() - .5) * .48));
    }
  }
  const texture = new T.DataTexture(data, size, size);
  texture.name = '红沙坡面与矿物颗粒';
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function sandMaterial(noise, clock, sun, pawprints) {
  const material = new T.MeshStandardMaterial({
    color: '#6e2629', roughness: .96, map: bakeSandDetail(sun),
  });
  material.addEventListener('dispose', () => {
    pawprints.pages.dispose();
    pawprints.dents.dispose();
  });
  material.customProgramCacheKey = () => 'crimson-sand';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSandNoise = { value: noise };
    shader.uniforms.uSandTime = clock;
    shader.uniforms.uPawPages = { value: pawprints.pages };
    shader.uniforms.uPawDents = { value: pawprints.dents };
    shader.uniforms.uPawLastContact = pawprints.lastContact;
    shader.uniforms.uSandSun = { value: sun };
    shader.uniforms.uWetHorizon = { value: new T.Color('#783841') };
    shader.uniforms.uWetSky = { value: new T.Color('#45212d') };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float shoreDistance;
        varying vec3 vSandWorld;
        varying float vSandShore;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vSandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSandShore = shoreDistance;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uSandNoise;
        uniform float uSandTime;
        uniform vec3 uSandSun, uWetHorizon, uWetSky;
        varying vec3 vSandWorld;
        varying float vSandShore;
        ${crimsonPawprintRelief}
        ${crimsonSwash}`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec2 p = vSandWorld.xz;
        vec2 pd = mat2(.8, .6, -.6, .8) * p;
        vec4 reliefA = texture2D(map, p / ${tileMeters.toFixed(2)});
        vec4 reliefB = texture2D(map, pd / ${(tileMeters * .71).toFixed(3)} + .31);
        vec2 broad = texture2D(uSandNoise, p * .056 + .31).rg;
        float moisture = swashAt(p, uSandTime, vSandShore).z;
        float damp = smoothstep(.03, .84, moisture);
        float wet = smoothstep(.23, .95, moisture);
        float glass = wet * (1. - smoothstep(.12, .64, vSandShore));
        float cameraDistance = length(cameraPosition - vSandWorld);
        float grainNear = 1. - smoothstep(2.6, 8., cameraDistance);
        float mineral = .64 * reliefA.a + .36 * reliefB.a;
        float grit = texture2D(map, pd / 2.20 + .57).a - .5;
        float grain = (mineral - .5) * 1.12 + grit * 1.64;
        diffuseColor.rgb *= (.73 + .51 * broad.r) * (1. + grain * grainNear * (1. - .75 * wet));
        diffuseColor.rgb *= mix(1., .78, damp);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.29, .26, .24), wet);
        diffuseColor.rgb *= mix(1., .75, glass);`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(.46, .40, glass), wet);`)
      .replace('#include <aomap_fragment>', /* glsl */ `
        #include <aomap_fragment>
        vec2 slope = ((reliefA.rg - .5) + mat2(.8, -.6, .6, .8) * (reliefB.rg - .5)) * .55;
        float reliefStrength = (1. - .3 * damp) * (1. - .75 * wet) * grainNear;
        vec2 sunXZ = normalize(uSandSun.xz + 1e-6);
        float lit = mix(1., reliefA.b * reliefB.b, reliefStrength);
        vec2 reliefSlope = slope * reliefStrength;
        float printNear = (1. - smoothstep(4., 11., cameraDistance)) * (1. - .55 * wet);
        float dent = 0.;
        if (printNear > .01 && uSandTime - uPawLastContact < 30.) {
          float h = pawDentHeight(p);
          if (h < 0.) {
            const float step = .0075;
            vec2 gradient = vec2(
              pawDentHeight(p + vec2(step, 0.)) - pawDentHeight(p - vec2(step, 0.)),
              pawDentHeight(p + vec2(0., step)) - pawDentHeight(p - vec2(0., step))
            ) / (2. * step);
            reliefSlope += gradient * printNear;
            dent = clamp(-h / .009, 0., 1.) * printNear;

            // Sample the inside of the recess toward the low sun.
            float rise = .63 * uSandSun.y / length(uSandSun.xz);
            float occlusion = 0.;
            for (int k = 0; k < 4; k++) {
              float d = .009 * exp2(float(k));
              occlusion = max(occlusion, pawDentHeight(p + sunXZ * d) - (h + d * rise + .0005));
            }
            lit *= 1. - smoothstep(0., .003, occlusion) * printNear;
          }
        }
        vec3 flatNormal = normalize((vec4(normal, 0.) * viewMatrix).xyz);
        vec3 detailNormal = normalize(flatNormal + vec3(-reliefSlope.x, 0., -reliefSlope.y));
        float flatLight = max(dot(flatNormal, uSandSun), .04);
        float sideLight = clamp(dot(detailNormal, uSandSun) / flatLight, 0., 1.06);
        float contact = 1. - .30 * dent;
        reflectedLight.directDiffuse *= sideLight * mix(1., lit, .92) * contact;
        reflectedLight.indirectDiffuse *= mix(1., sideLight * mix(1., lit, .56), .54) * contact;
        reflectedLight.directSpecular *= .12 * wet;
        reflectedLight.indirectSpecular *= wet;`)
      .replace('#include <opaque_fragment>', /* glsl */ `
        vec3 eye = normalize(cameraPosition - vSandWorld);
        vec3 rippleNormal = normalize(vec3(-slope.x * .4, 1., -slope.y * .4));
        vec3 reflection = reflect(-eye, rippleNormal);
        float fresnel = .02 + .98 * pow(1. - max(dot(eye, rippleNormal), .02), 5.);
        float sheen = wet * (.035 + .19 * fresnel) + glass * (.025 + .14 * fresnel);
        vec3 reflectedSky = mix(uWetHorizon, uWetSky, smoothstep(.015, .65, reflection.y));
        float alignment = max(dot(reflection, uSandSun), 0.);
        reflectedSky += uWetHorizon * pow(alignment, 15.) * .42;
        outgoingLight = mix(outgoingLight, reflectedSky, sheen);
        #include <opaque_fragment>`);
  };
  return material;
}

function shellChip() {
  const geometry = new T.BufferGeometry();
  const positions = [0, .06, -.6];
  for (const [x, y, z] of [[-.73,.12,-.3], [-.93,.29,.18], [-.5,.49,.6], [-.16,.38,.54],
    [.2,.44,.72], [.55,.37,.46], [.74,.15,.02], [.39,.06,-.35]]) positions.push(x, y, z);
  const indices = [];
  for (let i = 1; i < positions.length / 3 - 1; i++) indices.push(0, i, i + 1);
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addShoreDetails(scene, ground, distance) {
  const next = seeded(38171);
  const dummy = new T.Object3D();
  const tint = new T.Color();
  function scatter(name, geo, palette, count, maxSize) {
    const mesh = new T.InstancedMesh(geo, new T.MeshStandardMaterial({ roughness: .88 }), count);
    mesh.name = name;
    mesh.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      const x = -17 + 35 * next();
      const shoreZ = -distance(x, 0) / .952;
      const z = shoreZ + .45 + next() ** 1.4 * 10.7;
      const size = .008 + maxSize * next() ** 2;
      const isShell = geo.type === 'BufferGeometry';
      dummy.position.set(x, ground(x, z) - (isShell ? .002 : .004), z);
      dummy.rotation.y = next() * 2 * Math.PI;
      dummy.scale.set(size * (.77 + next() * .58), size * .49, size * (.53 + next() * .40));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tint.set(palette[Math.floor(next() * palette.length)]);
      mesh.setColorAt(i, tint);
    }
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  scatter('深红沙中碎裂的贝壳', shellChip(), ['#9d7274', '#836970', '#ad7774'], 190, .034);
  scatter('湿岸旁的细小砾石', new T.IcosahedronGeometry(1, 0), ['#382328', '#4d292e', '#63353c'], 190, .049);
}

export function addCrimsonSand(scene, { ground, distance, noise, clock, sun }) {
  const columns = 180, rows = 86;
  const side = columns + 1;
  const positions = [], shore = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= columns; i++) {
      const k = i / columns * 2 - 1;
      const x = k * 38 + Math.sign(k) * 187 * k ** 4;
      const z = -distance(x, 0) / .952 - 2.8 + v * 15 + v ** 3 * 64;
      positions.push(x, ground(x, z), z);
      shore.push(distance(x, z));
      if (i === columns || j === rows) continue;
      const a = j * side + i, b = a + side;
      // SeaFloor.js's alternating diagonals retain an even triangulation over slopes.
      if ((i + j) % 2 === 0) indices.push(b + 1, a + 1, a, a, b, b + 1);
      else indices.push(b, a + 1, a, b, b + 1, a + 1);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('shoreDistance', new T.Float32BufferAttribute(shore, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const pawprints = createCrimsonPawprints(clock);
  const terrain = new T.Mesh(geometry, sandMaterial(noise, clock, sun, pawprints));
  terrain.userData.addPawPrint = pawprints.addPawPrint;
  terrain.name = '暗红细沙与湿润潮线';
  terrain.receiveShadow = true;
  scene.add(terrain);
  addShoreDetails(scene, ground, distance);
  return terrain;
}
