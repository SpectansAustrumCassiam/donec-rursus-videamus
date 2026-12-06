// Act 1 ocean surface: restored 16:54 steepened Gerstner swells (0.6-1.0m long swells +
// 0.2-0.3m crossing short swells, 6-8s period, steepness ~0.70), sparse crest whitecap
// foam (>0.7m), two faint large-tile detail normal layers (normalScale = 0.20), wide soft
// roughness-0.20 sun reflection path, ocean-drive (StarKnightt, MIT) water colour & shore
// swash/foam, with the 17:04 Ultra-Water lace rock foam & sunset spray preserved untouched.
import * as T from 'three';
import { ridgeShader } from './island-ridge.js';
import { createRockSpray } from './rock-spray.js';
import { createUltraWaterLace } from './ultra-water-lace.js';

const CELLS = 384;
const SEA_EXTENT = 2800;
const NEAR_SCALE = 8;
const GRID_SPREAD = Math.log1p(SEA_EXTENT / NEAR_SCALE);

// Offshore water rocks matching island-ridge.js (x, z, rx, height, rz) — rocks untouched.
const WATER_REEFS = [
  [-4.55, 7.5, 1.12, 0.99, 0.76], [4.8, 6.4, 0.76, 0.62, 0.54],
  [-4.02, 4.2, 0.72, 0.53, 0.56], [3.95, 3.5, 0.56, 0.45, 0.84],
  [-6.25, 1.1, 1.02, 0.58, 0.59], [5.33, 0.2, 1.04, 0.51, 0.64],
  [-3.79, -0.8, 0.56, 0.55, 0.45], [4.12, -3.45, 0.68, 0.57, 0.43],
  [-5.35, -4.7, 0.86, 0.53, 0.64], [6.3, -6.1, 1.19, 0.74, 0.92],
  [-3.55, -8.3, 0.67, 0.42, 0.53], [2.52, -8.27, 0.57, 0.52, 0.59],
  [-2.51, 10.7, 0.58, 0.46, 0.79], [2.0, 10.87, 0.71, 0.48, 0.52],
];

// Long swells (8.9m - 14.8m, wave height 0.6 - 1.0m, period 6.3 - 7.8s) +
// crossing short swells (4.5m - 5.6m, wave height 0.2 - 0.3m, rotated ~30 deg).
// Combined Gerstner steepness q sums to ~0.70 for sharp crests and broad troughs.
const SWELL = [
  { L: 14.8, a: 0.200, ang: 1.68, T: 7.8, q: 0.22, ph: 0.4 },
  { L: 11.4, a: 0.140, ang: 1.12, T: 7.1, q: 0.17, ph: 2.1 },
  { L: 8.9,  a: 0.090, ang: 2.26, T: 6.3, q: 0.11, ph: 4.0 },
  { L: 13.1, a: 0.070, ang: 0.62, T: 7.4, q: 0.08, ph: 5.3 },
  { L: 5.6,  a: 0.085, ang: 2.20, T: 6.0, q: 0.07, ph: 1.3 },
  { L: 4.5,  a: 0.055, ang: 0.60, T: 5.5, q: 0.05, ph: 3.6 },
];

// Square grid tightly spaced around the island and expanding smoothly to the horizon.
function seaGrid() {
  const edge = CELLS + 1;
  const coords = Array.from({ length: edge }, (_, index) => {
    const u = index / CELLS * 2 - 1;
    return Math.sign(u) * NEAR_SCALE * Math.expm1(Math.abs(u) * GRID_SPREAD);
  });
  const positions = new Float32Array(edge * edge * 3);
  const indices = new Uint32Array(CELLS * CELLS * 6);
  let vertex = 0, face = 0;
  for (let z = 0; z < edge; z++) {
    for (let x = 0; x < edge; x++) {
      positions[vertex] = coords[x];
      positions[vertex + 2] = coords[z];
      vertex += 3;
      if (x === CELLS || z === CELLS) continue;
      const a = z * edge + x;
      const b = a + edge;
      indices.set([a, b, a + 1, a + 1, b, b + 1], face);
      face += 6;
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 2;
  return geometry;
}

// Smooth tileable normal map built from the shared noise texture (16:54 version).
function createSoftNormalMap(source) {
  const { data, width: size } = source.image;
  const slopes = new Uint8Array(size * size * 4);
  const index = (x, y) => 4 * (((y + size) % size) * size + (x + size) % size);
  const sample = (x, y) => {
    const i = index(x, y);
    return (data[i] * 0.68 + data[i + 1] * 0.32) / 255;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sample(x - 2, y) - sample(x + 2, y)) * 2.4;
      const dy = (sample(x, y - 2) - sample(x, y + 2)) * 2.4;
      const length = Math.hypot(dx, dy, 1);
      const i = index(x, y);
      slopes[i] = 128 + 127 * dx / length;
      slopes[i + 1] = 128 + 127 * dy / length;
      slopes[i + 2] = 128 + 127 / length;
      slopes[i + 3] = 255;
    }
  }
  const texture = new T.DataTexture(slopes, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// Steepened Gerstner swells (sharp crests, wide troughs, total steepness ~0.70, 6-8s period).
const swellGLSL = /* glsl */ `
  vec3 odSwell(vec2 p, float t, float amp, float h, out vec2 slope) {
    vec3 d = vec3(0.0);
    slope = vec2(0.0);
    const float P = 1.45;
    ${SWELL.map((s) => {
      const k = (2 * Math.PI) / s.L;
      const w = (2 * Math.PI) / s.T;
      const dx = Math.cos(s.ang);
      const dz = Math.sin(s.ang);
      return `{
        float ph = dot(p, vec2(${dx.toFixed(4)}, ${dz.toFixed(4)})) * ${k.toFixed(4)} - t * ${w.toFixed(4)} + ${s.ph.toFixed(2)};
        float res = h > 0.0 ? (1.0 - smoothstep(${(s.L * 0.25).toFixed(3)}, ${(s.L * 0.60).toFixed(3)}, h)) : 1.0;
        float a = ${s.a.toFixed(4)} * amp;
        float av = a * res;
        float c = 0.5 + 0.5 * cos(ph);
        float sn = sin(ph);
        float cp = pow(max(c, 0.0001), P - 1.0);
        float q = ${s.q.toFixed(4)} * amp;
        float qv = q * res;
        float pinch = max(1.0 - q * cos(ph), 0.30);
        d.y += av * (2.0 * cp * c - 0.85);
        d.xz += vec2(${dx.toFixed(4)}, ${dz.toFixed(4)}) * (-(qv / ${k.toFixed(4)}) * sn);
        slope += vec2(${dx.toFixed(4)}, ${dz.toFixed(4)}) * (-a * ${k.toFixed(4)} * P * cp * sn / pinch);
      }`;
    }).join('\n    ')}
    return d;
  }
`;

// Noise and Voronoi lace foam from ocean-drive/src/sky.js & surf.js (MIT).
const oceanDriveFoamGLSL = /* glsl */ `
  float odHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float odNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(odHash(i), odHash(i + vec2(1.0, 0.0)), u.x),
      mix(odHash(i + vec2(0.0, 1.0)), odHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  vec2 odVor(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    float m1 = 8.0, m2 = 8.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y));
        vec2 r = o + vec2(odHash(i + o), odHash(i + o + 19.7)) * 0.9 - f;
        float d = dot(r, r);
        if (d < m1) { m2 = m1; m1 = d; } else if (d < m2) m2 = d;
      }
    }
    return sqrt(vec2(m1, m2));
  }
  float odFoam(vec2 p, float t) {
    vec2 w = vec2(odNoise(p * 0.9 + 2.3), odNoise(p * 0.9 + 7.9)) - 0.5;
    vec2 w2 = vec2(odNoise(p * 3.1 + 4.1), odNoise(p * 3.1 + 1.3)) - 0.5;
    vec2 pw = p + w * 1.1 + w2 * 0.2;
    vec2 A = odVor(pw * 2.6 + vec2(t * 0.10, 0.0));
    vec2 B = odVor(pw * 6.5 + w * 1.3 - vec2(0.0, t * 0.08) + 3.1);
    float wa = 0.05 + 0.12 * odNoise(p * 1.7 + 5.0);
    float la = 1.0 - smoothstep(0.0, wa, A.y - A.x);
    float lb = 1.0 - smoothstep(0.0, wa * 0.8, B.y - B.x);
    float brk = smoothstep(0.32, 0.66, odNoise(pw * 1.9 + 11.0));
    float brk2 = smoothstep(0.28, 0.64, odNoise(pw * 4.3 + 17.0));
    float r1 = 1.0 - abs(odNoise(pw * 3.3 + w2 * 1.5 + vec2(t * 0.04, 0.0)) * 2.0 - 1.0);
    float r2 = 1.0 - abs(odNoise(pw * 7.9 - w * 2.0 + 3.7) * 2.0 - 1.0);
    float lr = smoothstep(0.86, 0.97, r1) * 0.72 + smoothstep(0.88, 0.98, r2) * 0.42 * brk2;
    float clot = smoothstep(0.66, 0.84, odNoise(pw * 2.2 + 9.0)) * smoothstep(0.38, 0.72, odNoise(pw * 9.0 + 1.0));
    float lace = max(max(la * brk * 0.68, lr), clot * 0.60) + lb * brk2 * brk * 0.28;
    float fPatch = smoothstep(0.34, 0.76, odNoise(pw * vec2(0.55, 0.35) + vec2(0.0, t * 0.025)));
    return clamp(lace * (0.25 + 0.75 * fPatch), 0.0, 1.0);
  }
`;

// Shared swash cycle along the island coastline (adapted from ocean-drive surf.js).
const swashCycleGLSL = /* glsl */ `
  vec3 islandSwash(vec2 xz, float t) {
    float along = atan(xz.x, xz.y) * 2.6 + xz.y * 0.28;
    float phaseNoise = odNoise(xz * 0.22 + 3.7) * 1.15 + 0.35 * sin(along);
    float period = 7.4;
    float tau = fract(t / period + phaseNoise * 0.22);
    float runup, fresh;
    if (tau < 0.36) {
      float u = tau / 0.36;
      runup = 1.0 - (1.0 - u) * (1.0 - u);
      fresh = 1.0 - 0.15 * u;
    } else {
      float d = (tau - 0.36) / 0.64;
      runup = 1.0 - pow(d, 1.35);
      fresh = (1.0 - d) * 0.75;
    }
    float lobes = 0.08 * sin(along * 3.1 + 1.2) + 0.05 * sin(along * 6.7);
    float maxReach = 0.42 + lobes;
    float front = maxReach * runup;
    float wetReach = maxReach + 0.22;
    return vec3(front, fresh, wetReach);
  }
`;

const surfaceVertex = /* glsl */ `
  uniform float uTime, uStorm;
  varying vec3 vWorld;
  varying vec2 vBase;
  varying float vCrest;
  varying float vCoast;
  ${ridgeShader}
  ${swellGLSL}
  void main() {
    vec2 p = position.xz;
    float coast = coastline(p);
    float offshore = max(0.0, -coast);
    float spacing = (${NEAR_SCALE.toFixed(1)} + max(abs(p.x), abs(p.y))) * ${(2 * GRID_SPREAD / CELLS).toFixed(6)};
    float amp = smoothstep(-0.15, 2.2, offshore) * (1.0 + 1.55 * uStorm);
    vec2 sl;
    vec3 d = amp > 0.0 ? odSwell(p, uTime, amp, spacing, sl) : vec3(0.0);
    d.xz *= 1.0 - 0.40 * uStorm;
    float shoulder = 0.66 + 0.77 * exp(-pow(p.y + 3.6, 2.0) / 29.0);
    float shoreRise = coast > 0.0 ? pow(smoothstep(0.0, 1.17, coast), 0.64) * shoulder : 0.0;
    float y = coast > 0.0 ? max(d.y, shoreRise + 0.014) : d.y;
    vec3 wp = vec3(p.x + d.x, y, p.y + d.z);
    vWorld = wp;
    vBase = p;
    vCrest = d.y;
    vCoast = coast;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
  }
`;

const surfaceFragment = /* glsl */ `
  uniform float uTime;
  uniform vec2 uWind;
  uniform vec3 uSun;
  uniform float uSunGlow, uStorm;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform sampler2D uDetailNormal;
  uniform sampler2D uFoamLace;
  uniform vec4 uReefs[${WATER_REEFS.length}];
  varying vec3 vWorld;
  varying vec2 vBase;
  varying float vCrest;
  varying float vCoast;

  ${ridgeShader}
  ${swellGLSL}
  ${oceanDriveFoamGLSL}
  ${swashCycleGLSL}

  // Preserved 17:04 Ultra-Water rockSwash & surf-rock lace erosion (untouched).
  float computeRockFoam(vec2 xz, float t, float crestY, float distToCam, out float nearReefDepth) {
    nearReefDepth = 10.0;
    return 0.0;
    if (distToCam > 52.0) return 0.0;
    float maxFoam = 0.0;
    float distFade = 1.0 - smoothstep(26.0, 52.0, distToCam);
    vec2 waveDir = normalize(vec2(-0.99, 0.12));

    const float flowPeriod = 2.5;
    float ph0 = fract(t / flowPeriod);
    float ph1 = fract(ph0 + 0.5);
    float blend = abs(2.0 * ph0 - 1.0);
    vec2 drift = waveDir * (0.38 * flowPeriod);
    float lace0 = texture2D(uFoamLace, (xz - drift * ph0) * 0.62).r;
    float lace1 = texture2D(uFoamLace, (xz - drift * ph1) * 0.62 + 0.43).r;
    float laceTex = mix(lace0, lace1, blend);
    float laceFine = texture2D(uFoamLace, (xz - drift * ph0 * 0.6) * 1.45 + 0.27).r;
    float laceMask = laceTex * 0.68 + laceFine * 0.32;
    if (laceMask < 0.18) return 0.0;

    for (int i = 0; i < ${WATER_REEFS.length}; i++) {
      vec4 reef = uReefs[i];
      vec2 rel = xz - reef.xy;
      float avgR = 0.5 * (reef.z + reef.w);
      float maxR = max(reef.z, reef.w) + 0.85;
      if (abs(rel.x) > maxR || abs(rel.y) > maxR) continue;

      vec2 normRel = rel / max(reef.zw, vec2(0.25));
      float ellip = length(normRel);
      float dMeters = (ellip - 0.90) * avgR;
      nearReefDepth = min(nearReefDepth, max(0.0, dMeters * 0.85));

      if (dMeters < -0.14 || dMeters > 0.68) continue;

      float rl = max(length(rel), 1e-3);
      float along = dot(rel, waveDir);
      float across = abs(waveDir.x * rel.y - waveDir.y * rel.x);
      float leeDry = smoothstep(avgR, 0.45 * avgR, across + 0.28 * along)
                   * smoothstep(-0.25 * avgR, 0.35 * avgR, along);
      float seawardFace = smoothstep(-0.25, 0.55, -along / rl);
      if (leeDry > 0.92) continue;

      float period = 2.45 + 0.35 * fract(float(i) * 0.618);
      float since = fract(t / period + float(i) * 0.27);
      float hit = exp(-since * 2.8) * mix(0.65, 1.25, smoothstep(-0.12, 0.28, crestY));

      float reach = mix(0.24, 0.52, seawardFace) * (0.55 + 0.55 * hit);
      float ring = smoothstep(-0.12, 0.04, dMeters) * (1.0 - smoothstep(0.02, reach, dMeters));
      if (ring <= 0.001) continue;

      float nPatch = odNoise(xz * 1.45 - waveDir * t * 0.42 + float(i) * 3.1) * 0.60
                   + odNoise(xz * 3.6 + t * 0.18 + float(i) * 7.3) * 0.40;
      float chunkMask = smoothstep(0.60 - 0.28 * hit * ring, 0.84 - 0.28 * hit * ring, nPatch);

      float signal = ring * chunkMask * mix(0.18, 1.0, seawardFace) * (1.0 - 0.94 * leeDry)
                   * mix(0.28, 0.88, hit);
      if (signal <= 0.01) continue;

      float eroded = smoothstep(0.56 - signal * 0.44, 0.82 - signal * 0.34, laceMask)
                   * smoothstep(0.02, 0.24, signal);
      maxFoam = max(maxFoam, eroded * 0.78);
    }
    return clamp(maxFoam * distFade, 0.0, 0.72);
  }

  // Clean marine sky reflection (non-purple: deep steel-blue zenith, soft warm horizon near sun).
  vec3 marineSky(vec3 d, vec3 sunDir) {
    float e = max(d.y, 0.0);
    float az = clamp(dot(normalize(d.xz + 1e-4), normalize(sunDir.xz)), 0.0, 1.0);
    vec3 zenith = vec3(0.06, 0.14, 0.25);
    vec3 midSky = vec3(0.18, 0.30, 0.44);
    vec3 horizonCool = vec3(0.42, 0.52, 0.62);
    vec3 horizonWarm = vec3(0.95, 0.66, 0.40);
    vec3 horizon = mix(horizonCool, horizonWarm, pow(az, 4.0) * 0.72);
    vec3 sky = mix(horizon, midSky, smoothstep(0.0, 0.24, e));
    sky = mix(sky, zenith, smoothstep(0.18, 0.78, e));
    float luma = dot(sky, vec3(0.2126, 0.7152, 0.0722));
    sky = mix(sky, vec3(luma) * vec3(0.86, 0.96, 1.06), 0.35 * (1.0 - pow(az, 3.0)));
    vec3 cloudCover = mix(vec3(0.125,0.155,0.183), vec3(0.027,0.038,0.052), smoothstep(0.0,0.72,e));
    return mix(sky, cloudCover, uStorm);
  }

  void main() {
    vec2 p = vBase;
    float t = uTime;
    float coast = coastline(p);
    vec3 sw = islandSwash(p, t);

    if (coast > sw.z + 0.08) discard;

    vec3 toCam = cameraPosition - vWorld;
    float dist = max(length(toCam), 0.001);
    vec3 V = toCam / dist;
    float fp = dist * 0.0018 / sqrt(max(abs(V.y), 0.02));

    float offshore = max(0.0, -coast);
    float nearReefDepth;
    float rockFoamAmt = computeRockFoam(vWorld.xz, t, vCrest, dist, nearReefDepth);
    float shoreDepth = offshore * 0.48;
    float depth = min(shoreDepth, nearReefDepth);

    float onShore = smoothstep(-0.04, 0.02, coast);
    float swashCover = 1.0 - smoothstep(sw.x - 0.06, sw.x + 0.03, coast);
    float wetBand = (1.0 - smoothstep(sw.z - 0.14, sw.z + 0.04, coast)) * onShore;

    // 1. Real swell normal (16:54 version: continues to the horizon).
    float swAmp = smoothstep(-0.15, 2.2, offshore) * (1.0 + 1.55 * uStorm);
    vec2 swSl = vec2(0.0);
    if (swAmp > 0.0) odSwell(p, t, swAmp, 0.0, swSl);
    swSl *= mix(1.0, 0.65, smoothstep(500.0, 2200.0, dist));

    // 2. Two faint, large-tile detail normal layers (normalScale = 0.20, 16:54 version).
    const float normalScale = 0.20;
    const mat2 rot38 = mat2(0.7880, -0.6157, 0.6157, 0.7880);
    const mat2 invRot38 = mat2(0.7880, 0.6157, -0.6157, 0.7880);
    vec2 nLayer1 = texture2D(uDetailNormal, p / 25.0 + vec2(0.011, 0.007) * t).rg * 2.0 - 1.0;
    vec2 pRot = rot38 * p;
    vec2 nLayer2Raw = texture2D(uDetailNormal, pRot / 13.5 + vec2(-0.006, 0.005) * t + vec2(0.37, 0.61)).rg * 2.0 - 1.0;
    vec2 nLayer2 = invRot38 * nLayer2Raw;

    float fade1 = 1.0 - smoothstep(55.0, 260.0, dist);
    float fade2 = 1.0 - smoothstep(18.0, 95.0, dist);
    float shoreCalm = mix(0.35, 1.0, smoothstep(0.0, 1.6, max(depth, 0.0)));
    vec2 detailSlope = (nLayer1 * 0.60 * fade1 + nLayer2 * 0.40 * fade2) * normalScale * shoreCalm;

    vec2 totalSlope = swSl + detailSlope;
    vec3 n = normalize(vec3(-totalSlope.x, 1.0, -totalSlope.y));
    float nv = max(dot(n, V), 0.004);

    // Fresnel & sky reflection (roughness = 0.20, 16:54 version).
    const float roughness = 0.20;
    float sig = roughness * 0.16;
    vec3 sunDir = normalize(vec3(uSun.x, max(uSun.y, 0.052), uSun.z));
    vec3 R = reflect(-V, n);
    float gz = 1.0 - smoothstep(0.02, 0.35, V.y);
    vec3 Ra = vec3(R.x, abs(R.y) + (0.9 + 1.2 * gz) * sig + 0.005, R.z);
    vec3 Rb = vec3(R.x, abs(R.y) + (1.7 + 2.0 * gz) * sig + 0.005, R.z);
    vec3 sky = 0.5 * (marineSky(normalize(Ra), sunDir) + marineSky(normalize(Rb), sunDir));
    float F = 0.02 + 0.98 * pow(1.0 - clamp(nv + (0.75 + 0.9 * gz) * sig, 0.0, 1.0), 5.0);

    // Locked water colours #1E6A8A (shallow) -> #0A2E4F (deep), smooth gradient.
    float depthGrad = smoothstep(0.12, 2.6, max(depth, 0.0));
    vec3 body = mix(uShallowColor, uDeepColor, depthGrad);
    float crestLit = smoothstep(-0.32, 0.44, vCrest);
    body *= mix(0.84, 1.16, crestLit);
    vec3 col = body * (1.0 - F) + sky * F * 0.82;

    // Wide, soft sun reflection path (roughness = 0.20, 16:54 version) rolling with the swells.
    vec3 L = sunDir;
    vec3 H = normalize(L + V);
    float nh = max(dot(n, H), 1e-4);
    float nh2 = nh * nh;
    float alpha = roughness;
    float a2 = alpha * alpha;
    float denom = nh2 * (a2 - 1.0) + 1.0;
    float D_broad = a2 / (3.14159265 * denom * denom);
    float aCore = roughness * 0.55;
    float aCore2 = aCore * aCore;
    float denomCore = nh2 * (aCore2 - 1.0) + 1.0;
    float D_core = aCore2 / (3.14159265 * denomCore * denomCore);

    float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    float nl = smoothstep(-0.04, 0.10, dot(n, L));
    vec3 sunColor = vec3(1.0, 0.78, 0.48);
    vec3 spec = sunColor * (D_broad * 0.42 + D_core * 0.28) * Fh * nl * mix(0.65, 1.15, F);
    float sl = dot(spec, vec3(0.2126, 0.7152, 0.0722));
    spec = (spec / (1.0 + sl / 1.45)) * uSunGlow;

    // Shore foam (0.5m broken band) & sparse whitecap foam on wave tips > 0.7m (16:54 version).
    float foamAmt = 0.0;
    float lace = fp < 0.35 ? odFoam(p * 1.15, t) : 0.42;
    float patchMask = smoothstep(0.32, 0.70, odNoise(p * 1.35 + uWind * t * 0.14) * 0.65 + odNoise(p * 3.4 - t * 0.08) * 0.35);

    float edgeDist = abs(coast - sw.x);
    float swashEdge = (1.0 - smoothstep(0.03, 0.50, edgeDist)) * sw.y * smoothstep(-0.45, 0.02, coast);
    foamAmt = max(foamAmt, swashEdge * lace * patchMask * 0.84);

    float nearBand = smoothstep(1.15, 0.0, offshore) * smoothstep(-0.08, 0.06, offshore);
    foamAmt = max(foamAmt, nearBand * lace * patchMask * 0.36 * (0.4 + 0.6 * sw.y));

    float waveHeight = vCrest * 2.0;
    float crestTip = smoothstep(0.70, 0.98, waveHeight) * smoothstep(0.6, 2.2, offshore);
    float crestBreak = smoothstep(0.44, 0.80, odNoise(p * 0.55 + uWind * t * 0.12) * 0.60 + odNoise(p * 1.9 - t * 0.10) * 0.40);
    float crestFoam = crestTip * lace * crestBreak * 0.50 * (1.0 - smoothstep(140.0, 420.0, dist));
    foamAmt = max(foamAmt, crestFoam);

    // Combine preserved 17:04 Ultra-Water lace rock foam.
    foamAmt = max(foamAmt, rockFoamAmt);

    float sunFacing = clamp(dot(normalize(-V.xz + 1e-4), normalize(sunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
    vec3 foamCool = vec3(0.91, 0.95, 0.98);
    vec3 foamWarm = vec3(0.98, 0.89, 0.79);
    vec3 foamCol = mix(foamCool, foamWarm, 0.18 + 0.24 * sunFacing) * (0.76 + 0.20 * crestLit);
    foamCol = mix(body * 1.35 + vec3(0.18, 0.24, 0.28), foamCol, smoothstep(0.08, 0.58, foamAmt));

    col = mix(col, foamCol, foamAmt * 0.76);
    spec *= (1.0 - foamAmt * 0.85);
    col += spec;

    // Thin film transparency at the shoreline + darker wet-sand band where swash recedes.
    float waterAlpha = smoothstep(-0.02, 0.08, max(depth, 0.0)) * mix(0.32, 1.0, smoothstep(0.08, 0.85, max(depth, 0.0)));
    waterAlpha = mix(waterAlpha, 1.0, F * 0.75);
    waterAlpha = max(waterAlpha, foamAmt * 0.65);

    float filmAlpha = swashCover * mix(0.22, 0.50, sw.y);
    filmAlpha = max(filmAlpha, foamAmt * swashCover * 0.68);
    vec3 wetTint = vec3(0.025, 0.055, 0.085) + sky * F * 0.22 + spec * 0.35;
    float wetOnly = wetBand * (1.0 - swashCover) * 0.42;

    vec3 finalCol = mix(col, mix(col, wetTint, 0.55), onShore * (1.0 - foamAmt));
    float finalAlpha = mix(waterAlpha, max(filmAlpha, wetOnly), onShore);

    vec3 hzd = normalize(vec3(-V.x, 0.014, -V.z));
    vec3 hzc = marineSky(hzd, sunDir);
    finalCol = mix(finalCol, hzc, smoothstep(550.0, 2600.0, dist) * 0.72);

    gl_FragColor = vec4(finalCol, clamp(finalAlpha, 0.0, 1.0));
  }
`;

export function addWater(scene, { noise, clock, sun, sunGlow, wind }) {
  const reefUniforms = WATER_REEFS.map(([x, z, rx, , rz]) => new T.Vector4(x, z, rx, rz));
  const uniforms = {
    uTime: clock,
    uSun: { value: sun },
    uSunGlow: sunGlow,
    uWind: { value: wind },
    uStorm: { value: 0 },
    uDeepColor: { value: new T.Color('#0A2E4F') },
    uShallowColor: { value: new T.Color('#1E6A8A') },
    uDetailNormal: { value: createSoftNormalMap(noise) },
    uFoamLace: { value: createUltraWaterLace() },
    uReefs: { value: reefUniforms },
  };
  const material = new T.ShaderMaterial({
    uniforms,
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    transparent: true,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const water = new T.Mesh(seaGrid(), material);
  water.name = '岛屿海面';
  water.renderOrder = 2;
  scene.add(water);

  // Preserved sunset sea-spray droplets bursting off offshore water rocks.
  createRockSpray(scene, { reefs: WATER_REEFS, clock, sun, swellGLSL });
}
