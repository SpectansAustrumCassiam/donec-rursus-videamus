import * as T from 'three';
import { crimsonLight } from './coast-atmosphere.js';
import { beachShader } from './coast-land.js';
import { createRockContactField } from './water-rock-contact.js';
import { createUltraWaterLace } from './ultra-water-lace.js';
import { crimsonSwash } from './crimson-swash.js';
import { addCrimsonReflection, crimsonSeaOptics } from './crimson-sea-optics.js';
import { createCrimsonSunVisibility } from './crimson-cloud-visibility.js';

const oldRadius = 2 * Math.asin(crimsonLight.radius * .5);
const sunRadius = oldRadius * 2;
const sunBearing = .262;
const sunAltitude = sunRadius + .001;
const sun = new T.Vector3(
  Math.sin(sunBearing) * Math.cos(sunAltitude),
  Math.sin(sunAltitude),
  -Math.cos(sunBearing) * Math.cos(sunAltitude),
);
// The optical disc is half below sea level. Keep the existing scene light for shading.
const crimsonHorizonSun = new T.Vector3(Math.sin(sunBearing), 0, -Math.cos(sunBearing));
const crimsonHorizonSunRadius = T.MathUtils.degToRad(7);
const highMoonElevation = T.MathUtils.degToRad(24);
const crimsonHighMoon = new T.Vector3(
  Math.sin(sunBearing) * Math.cos(highMoonElevation),
  Math.sin(highMoonElevation),
  -Math.cos(sunBearing) * Math.cos(highMoonElevation),
);
// Put the water's light sample at the centroid of the visible half-disc.
const visibleSunElevation = crimsonHorizonSunRadius * 4 / (3 * Math.PI);
const reflectedSunDirection = crimsonHorizonSun.clone().multiplyScalar(Math.cos(visibleSunElevation));
reflectedSunDirection.y = Math.sin(visibleSunElevation);
const wind = new T.Vector2(.22, .976).normalize();

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime, uSunRadius, uSunVisibility;
  uniform vec3 uSun, uZenith, uCloud, uHaze, uSunCore, uSunEdge;
  varying vec3 vDirection;

  // Ocean Drive's forward-scattering lobe (src/sky.js), evaluated at the disc edge.
  float sunScattering(float distanceToLimb) {
    const float g = .86;
    float alignment = 1. - .5 * distanceToLimb * distanceToLimb;
    return .0796 * (1. - g * g) / pow(1. + g * g - 2. * g * alignment, 1.5);
  }

  void main() {
    vec3 ray = normalize(vDirection);
    float height = max(ray.y, 0.);
    float longitude = atan(ray.x, -ray.z) / 6.283185307 + .5;
    float towardSun = max(dot(normalize(ray.xz + 1e-5), normalize(uSun.xz)), 0.);
    float arc = distance(ray, uSun);
    vec3 horizon = uHaze * mix(.71, 1., pow(towardSun, 3.));
    vec3 color = mix(horizon, uZenith, smoothstep(.01, .58, height));
    float aboveLimb = max(0., arc - uSunRadius);
    color += uHaze * .21 * exp(-5. * aboveLimb);
    vec3 clearSky = color;

    // Both layers share a single advected coordinate, including their domain warp.
    // The noise tiles and their integer harmonics meet again at each 60 s loop.
    float cloudLongitude = longitude * 5. - fract(uTime / 60.);
    vec2 bankUV = vec2(cloudLongitude, height * 1.92 + .23);
    vec2 eddies = texture2D(uNoise, bankUV * vec2(1., .6) + .31).rg - .5;
    bankUV += eddies * vec2(.058, .22);
    float broad = texture2D(uNoise, bankUV).r;
    float fine = texture2D(uNoise, bankUV * vec2(3., 2.9) + .26).g;
    float bank = smoothstep(.435, .635, .79 * broad + .21 * fine);
    float lower = texture2D(uNoise, bankUV - vec2(.004, .018)).r;
    float rim = smoothstep(.018, .095, broad - lower) * (1. - smoothstep(.65, .88, bank));
    float bankMask = smoothstep(.025, .13, height) * (1. - smoothstep(.48, .78, height));
    vec3 cloudColor = mix(uCloud, uHaze * .58, rim * .84);
    float bankOpacity = bank * bankMask * .94;
    color = mix(color, cloudColor, bankOpacity);

    vec2 wisps = vec2(2. * cloudLongitude + .37, height * 4.9 + .09);
    float high = texture2D(uNoise, wisps + eddies * vec2(.04, .11)).g;
    high = smoothstep(.44, .66, high) * smoothstep(.15, .26, height);
    float highOpacity = high * .49;
    color = mix(color, uCloud * .82 + uZenith * .28, highOpacity);

    float directSun = uSunVisibility * (1. - bankOpacity) * (1. - highOpacity);
    vec3 halo = uSunEdge * (.013 * sunScattering(aboveLimb));
    color += halo * mix(directSun, 1., smoothstep(.012, .10, aboveLimb));
    float disc = 1. - smoothstep(uSunRadius - .002, uSunRadius + .0025, arc);
    disc *= smoothstep(0., .0011, ray.y);
    float radial = clamp(arc / uSunRadius, 0., 1.);
    float limb = sqrt(max(0., 1. - radial * radial));
    vec2 solarTangent = normalize(vec2(-uSun.z, uSun.x));
    vec2 solarUV = vec2(dot(ray.xz, solarTangent), ray.y - uSun.y) / uSunRadius;
    float mottling = texture2D(uNoise, solarUV * vec2(.21, .43) + .57).r - .5;
    float limbDarkening = limb * mix(.61, .89, smoothstep(0., .74, solarUV.y));
    vec3 sunColor = mix(uSunEdge, uSunCore, limbDarkening) * (1. + .20 * mottling);
    // Put the existing disc behind both cloud layers at this view direction.
    float visibleDisc = disc * directSun;
    color += (sunColor - clearSky - halo) * visibleDisc;

    float fog = exp(-abs(ray.y) * 31.) * (.37 + .25 * pow(towardSun, 4.));
    color = mix(color, horizon * .97, fog * (1. - visibleDisc * .43));
    gl_FragColor = vec4(color, 1.);
  }
`;

function seaGeometry() {
  const geometry = new T.PlaneGeometry(2, 2, 168, 168);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position');
  const spread = coordinate => coordinate * 19 + Math.sign(coordinate) * 1331 * Math.abs(coordinate) ** 4.5;
  for (let i = 0; i < positions.count; i++) {
    positions.setXYZ(i, spread(positions.getX(i)), 0, spread(positions.getZ(i)));
  }
  geometry.computeBoundingSphere();
  return geometry;
}

// Two independently advected micro-normal layers, packed into one texture.
function microNormals(noise) {
  const { data, width: size } = noise.image;
  const slopes = new Uint8Array(size * size * 4);
  const offset = (x, y) => 4 * (((y + size) % size) * size + (x + size) % size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = offset(x, y), west = offset(x - 1, y), east = offset(x + 1, y);
      const north = offset(x, y - 1), south = offset(x, y + 1);
      for (let band = 0; band < 2; band++) {
        slopes[i + band * 2] = T.MathUtils.clamp(128 + (data[west + band] - data[east + band]) * 7, 0, 255);
        slopes[i + band * 2 + 1] = T.MathUtils.clamp(128 + (data[north + band] - data[south + band]) * 7, 0, 255);
      }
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

const seaVertex = /* glsl */ `
  uniform float uTime;
  uniform vec4 uWaves[4];
  varying vec3 vSurface, vNormal;
  ${beachShader}
  ${crimsonSwash}

  void main() {
    vec2 p = position.xz;
    // Ocean Drive's analytic swell with shoreline damping and a distance fade.
    float shore = smoothstep(-.24, 3.6, -coastline(p));
    float dist = length(p - cameraPosition.xz);
    float amp = mix(.24, 1., shore) * (1. - smoothstep(44., 167., dist));
    float spatial = max(length(p) * .039, .23);
    vec3 displaced = position;
    vec2 slope = vec2(0.);
    for (int i = 0; i < 4; i++) {
      vec4 wave = uWaves[i];
      float k = 6.283185307 / wave.z;
      float phase = dot(p, wave.xy) * k - sqrt(9.81 * k) * uTime + float(i) * 1.83;
      float live = amp * (1. - smoothstep(.25, .60, spatial / wave.z));
      float span = wave.w * live;
      float sine = sin(phase), cosine = cos(phase);
      displaced += vec3(cosine * wave.x * .51, sine, cosine * wave.y * .51) * span;
      slope += wave.xy * (span * k * cosine);
    }
    float shoreDistance = coastline(displaced.xz);
    if (shoreDistance > -1.5 && shoreDistance < SWASH_LANDWARD_LIMIT) {
      vec4 film = swashAt(displaced.xz, uTime, shoreDistance);
      float bed = swashBeachHeight(displaced.xz, shoreDistance);
      float wash = smoothstep(-1.45, -.30, shoreDistance);
      float behindFront = film.y / BEACH_SLOPE;
      float filmHeight = bed + swashSheetDepth(behindFront, film.w);
      displaced.y = max(mix(displaced.y, filmHeight, wash), bed + .003);
      slope *= mix(1., .25, wash);
    }
    vSurface = displaced;
    vNormal = normalize(vec3(-slope.x, 1., -slope.y));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.);
  }
`;

const seaFragment = /* glsl */ `
  uniform sampler2D uNormals, uRockContact, uFoamLace;
  uniform vec4 uRockBounds;
  uniform vec2 uWind;
  uniform float uTime, uSunVisibility;
  uniform vec3 uSun, uDeep, uShallow, uSkyReflection, uHaze, uFoam;
  uniform vec3 uSwashFoam;
  varying vec3 vSurface, vNormal;
  ${beachShader}
  ${crimsonSwash}

  // Ultra-Water contact & aiimpl/reality-js (MIT) noise-contour foam lace.
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + 1.0), u.x), u.y);
  }

  float fbm(vec2 p) {
    float s = 0., a = .5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      a *= .5;
    }
    return s;
  }

  // aiimpl/reality-js shaders.js (MIT): laceLayer & lace (two layers swapping every 2.2 s).
  float laceLayer(vec2 q, float cov, float t, float seed) {
    vec2 qs = vec2(q.x * 5.5, q.y * 6.5) + seed;
    vec2 qq = qs + 0.6 * vec2(fbm(qs * 0.5 + vec2(1.3, t * 0.35)), fbm(qs * 0.5 + vec2(8.1 - t * 0.3, 0.))) - 0.3;
    qq += 0.15 * vec2(fbm(qq * 3. + vec2(0., t * 0.8)), fbm(qq * 3. + vec2(4.3 + t * 0.7, 0.))) - 0.07;
    float n1v = fbm(qq * 1.6 + 5.) * 0.65 + fbm(qq * 3.7 + 11.) * 0.35;
    float r = 1. - abs(2. * n1v - 1.);
    float n2v = fbm(qq * 3.1 + 17.);
    float r2 = 1. - abs(2. * n2v - 1.);
    float fz = vnoise(qq * vec2(18., 18.)) * 0.6 + vnoise(qq * vec2(45., 45.)) * 0.4 - 0.5;
    float w1 = 0.05 + 0.16 * cov, w2 = 0.04 + 0.12 * cov;
    float thread = max(smoothstep(1. - w1, 1. - w1 * 0.7, r + fz * 0.06), smoothstep(1. - w2, 1. - w2 * 0.7, r2 + fz * 0.06) * 0.85);
    float b = fbm(qq * 1.2 + 2.) * 0.6 + fbm(qq * 2.9 + 7.) * 0.4 + fz * 0.05;
    float th = 0.6 + (0.55 - cov) * 0.5;
    float sheet = smoothstep(th - 0.01, th + 0.02, b);
    float brk = smoothstep(0.62 - 0.45 * cov, 0.8 - 0.45 * cov, vnoise(qq * vec2(2.2, 2.2) + 7. + t * 0.2));
    return max(sheet, thread * mix(0.15, 1., brk)) * smoothstep(0.02, 0.12, cov);
  }

  float lace(vec2 q, float cov) {
    float f = 0.;
    for (int k = 0; k < 2; k++) {
      float ph = uTime / 2.2 + float(k) * 0.5;
      float fr = fract(ph);
      float wk = 1. - abs(2. * fr - 1.);
      vec2 off = hash22(vec2(floor(ph), float(k) * 7.3)) * 40.;
      f = max(f, laceLayer(q + off, cov * smoothstep(0., 0.5, wk), uTime, 0.));
    }
    f *= 0.88 + 0.16 * vnoise(q * vec2(40., 55.) + uTime * 0.5);
    f *= mix(1., smoothstep(0.15, 0.4, vnoise(q * vec2(60., 80.) + uTime * 0.7)), 0.5 * (1. - cov));
    return clamp(f * smoothstep(0.03, 0.3, cov), 0., 1.);
  }

  ${crimsonSeaOptics}

  float rockHeight(vec2 uv) {
    vec2 sampleRG = texture2D(uRockContact, uv).rg;
    if (sampleRG.g < .025) return -2.;
    return sampleRG.r / sampleRG.g * 2.5 - 1.;
  }

  float contactFoam(vec3 surface, vec3 waveNormal, float distanceToEye) {
    vec2 uv = (surface.xz - uRockBounds.xy) / uRockBounds.zw;
    if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) return 0.;
    float vth = surface.y - rockHeight(uv);
    float contact = smoothstep(.004, .027, vth) * (1. - smoothstep(.041, .166, vth));
    if (contact <= 0.) return 0.;

    const float reach = .16;
    vec2 stepUV = reach / uRockBounds.zw;
    vec2 slope = waveNormal.xz / max(.3, waveNormal.y) * reach;
    float east = rockHeight(uv + vec2(stepUV.x, 0.)) + slope.x;
    float west = rockHeight(uv - vec2(stepUV.x, 0.)) - slope.x;
    float north = rockHeight(uv + vec2(0., stepUV.y)) + slope.y;
    float south = rockHeight(uv - vec2(0., stepUV.y)) - slope.y;
    float exposed = max(max(east, west), max(north, south)) - surface.y;
    contact *= smoothstep(-.012, .039, exposed);
    if (contact <= 0.) return 0.;

    vec2 p = surface.xz;
    float patches = vnoise(p * 2.7 + uWind * uTime * .4) * .65 + vnoise(p * 7.1) * .35;
    contact *= smoothstep(.36, .68, patches) * (1. - smoothstep(18., 43., distanceToEye));
    const float period = 2.5;
    float phase0 = fract(uTime / period);
    float phase1 = fract(phase0 + .5);
    vec2 drift = uWind * (.23 * period);
    float first = texture2D(uFoamLace, (p - drift * phase0) * .52).r;
    float second = texture2D(uFoamLace, (p - drift * phase1) * .52 + .43).r;
    float lace = mix(first, second, abs(2. * phase0 - 1.));
    return contact * smoothstep(.245, .51, lace) * mix(.30, .50, lace);
  }

  void main() {
    vec2 p = vSurface.xz;
    float shoreDistance = coastline(p);
    vec2 footprint = fwidth(p);
    float filmMix = smoothstep(-1.35, -.32, shoreDistance);
    vec4 film = vec4(0.);
    if (shoreDistance > -1.5 && shoreDistance < SWASH_LANDWARD_LIMIT) film = swashAt(p, uTime, shoreDistance);
    float thickness = mix(max(-shoreDistance * .16 + vSurface.y, 0.), film.y, filmMix);
    float behindFront = film.y / BEACH_SLOPE;
    float sheetDepth = swashSheetDepth(behindFront, film.w);
    // Let the sand show through the advancing front and the thinning backwash.
    float sheetOpacity = smoothstep(0., .42, behindFront) * mix(.20, .64, (sheetDepth - .003) / .009);
    float opacity = mix(1., sheetOpacity, filmMix);
    vec3 sight = cameraPosition - vSurface;
    float distanceToEye = max(length(sight), .001);
    vec3 viewRay = sight / distanceToEye;
    float depth = max(0., -shoreDistance) * .16;

    // three.js-ocean-scene's two normal flows, with Ocean Drive's swell underneath.
    vec2 shoreward = p * vec2(.23, .31);
    vec2 a = texture2D(uNormals, shoreward + vec2(-.024, -.068) * uTime).rg;
    vec2 b = texture2D(uNormals, p * vec2(.41, .72) + vec2(.038, -.031) * uTime).ba;
    vec2 ripples = (a + b - 1.) * mix(.062, .22, exp(-distanceToEye / 39.));
    ripples *= mix(1., .65, filmMix);
    vec3 normal = normalize(vNormal + vec3(ripples.x, 0., ripples.y));
    vec3 reflected = reflect(-viewRay, normal);
    float cosView = max(dot(viewRay, normal), .002);
    float roughness = waterRoughness(normal);
    float f90 = max(1. - .7 * sqrt(roughness), .02);
    float fresnel = .02 + (f90 - .02) * pow(1. - cosView, 5.);
    vec3 tint = mix(uShallow, uDeep, smoothstep(.085, 1.3, depth));
    float aroundSun = pow(max(dot(normalize(reflected.xz + 1e-5), normalize(uSun.xz)), 0.), 7.);
    vec3 sky = mix(uSkyReflection, uHaze, .22 + .42 * aroundSun);
    sky *= mix(.64, 1.14, smoothstep(-.12, .21, reflected.y));
    vec3 radiance = mix(tint, terrainReflection(sky, vSurface, normal, roughness, distanceToEye),
      fresnel * mix(.45, 1., smoothstep(.08, .8, thickness)));
    radiance += uSunVisibility * reflectedSun(p, normal, viewRay, cosView, roughness, thickness, distanceToEye, footprint);
    radiance *= .88 + .24 * max(dot(normal, normalize(vec3(.51, .6, -.53))), 0.);

    if (shoreDistance > 0. && (shoreDistance >= SWASH_LANDWARD_LIMIT || opacity <= .001)) discard;
    float foam = contactFoam(vSurface, vNormal, distanceToEye);
    float shoreFoam = 0.;
    float foamStrength = filmMix * smoothstep(LOW_WATER, .16, film.x) * mix(.78, 1., smoothstep(-1., 0., film.w));
    if (foamStrength > .01 && behindFront > 0. && behindFront < 2.6) {
      float arrival = (swashNoise(vec2(p.x * .25, 7.)) - .5) * 1.12
        + (swashNoise(vec2(p.x * .72 + 3., 17.)) - .5) * .52;
      float tt = fract((uTime + arrival) / SWASH_PERIOD) * SWASH_PERIOD;
      float up = 1. - smoothstep(0., SWASH_UPRUSH, tt);
      float retreat = clamp((tt - SWASH_RETREAT) / SWASH_BACKWASH, 0., 1.);
      float covTime = (1.15 * exp(-tt / 1.55) + 0.36 * exp(-tt / 5.5)) * (1. - 0.55 * retreat * retreat);
      float inside = smoothstep(0., 0.05, behindFront) * (1. - smoothstep(1.2, 2.6, behindFront));
      float patchy = 0.55 + 0.9 * fbm(p * vec2(0.9, 1.6) + 7.);
      float cov = clamp(foamStrength * covTime * inside * patchy, 0., 1.);
      // Advect foam seaward with the retreating waterline and stretch lace into draining streaks.
      float advSeaward = film.x * 0.85 - retreat * retreat * 0.85;
      vec2 fq = vec2(p.x - film.x * 0.12, p.y - advSeaward);
      fq = vec2(fq.x * (1. + 0.35 * retreat), fq.y / (1. + 0.55 * retreat));
      float fm = lace(fq, cov);
      float edgeDist = behindFront + (vnoise(p * vec2(2.5, 3.7) + 3.) - 0.5) * 0.06;
      float edgeGauss = exp(-pow((edgeDist - 0.03) / 0.045, 2.)) * foamStrength * mix(0.75, 1.0, up) * (1. - 0.45 * retreat * retreat);
      float ed = edgeGauss * (0.7 + 0.3 * vnoise(fq * vec2(9., 30.)));
      fm = max(fm, smoothstep(0.32, 0.78, ed));
      shoreFoam = fm * smoothstep(0., 0.035, behindFront) * (1. - smoothstep(22., 58., distanceToEye));
    }
    radiance = mix(radiance, uFoam, foam);
    // The normal-flow source also fades the distant surface toward the atmosphere.
    float distanceFog = smoothstep(20., 145., distanceToEye);
    radiance = mix(radiance, uHaze * .43, distanceFog * .44);
    // Compose foam over thin water so broken bubbles still show above the sand.
    float waterAlpha = opacity * (1. - shoreFoam);
    float finalAlpha = waterAlpha + shoreFoam;
    vec3 finalColor = (radiance * waterAlpha + uSwashFoam * shoreFoam) / max(finalAlpha, .001);
    gl_FragColor = vec4(finalColor, finalAlpha);
  }
`;

export function addCrimsonSeaSky(scene, { noise, clock, rocks, highMoon = false }) {
  const color = value => ({ value: new T.Color(value) });
  const uNoise = { value: noise };
  const discDirection = highMoon ? crimsonHighMoon : crimsonHorizonSun;
  const waterSunDirection = highMoon ? crimsonHighMoon : reflectedSunDirection;
  const uSunVisibility = createCrimsonSunVisibility(noise, discDirection, crimsonHorizonSunRadius, clock);
  const sky = new T.Mesh(new T.SphereGeometry(1, 64, 32), new T.ShaderMaterial({
    name: 'Crimson sky',
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    uniforms: {
      uNoise, uTime: clock, uSunVisibility, uSun: { value: discDirection },
      uSunRadius: { value: 2 * Math.sin(crimsonHorizonSunRadius / 2) },
      uZenith: color('#341219'), uCloud: color('#200c13'), uHaze: color('#702e34'),
      uSunCore: color('#b82232'), uSunEdge: color('#921726'),
    },
    side: T.BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }));
  sky.name = '绯红低云与红日';
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  const contact = createRockContactField(rocks);
  const wave = (x, z, wavelength, amplitude) => {
    const direction = new T.Vector2(x, z).normalize();
    return new T.Vector4(direction.x, direction.y, wavelength, amplitude);
  };
  const material = new T.ShaderMaterial({
    name: 'Crimson sea',
    uniforms: {
      uTime: clock, uSunVisibility, uSun: { value: waterSunDirection }, uWind: { value: wind },
      uSunColor: color('#d9142f'),
      uNormals: { value: microNormals(noise) },
      uRockContact: { value: contact.texture }, uRockBounds: { value: contact.bounds },
      uFoamLace: { value: createUltraWaterLace() },
      uWaves: { value: [
        wave(.25, .95, 7.4, .105),
        wave(-.41, .91, 4.55, .057),
        wave(.64, .76, 2.84, .028),
        wave(-.62, .78, 1.56, .014),
      ] },
      uDeep: color('#2f1017'), uShallow: color('#491923'), uSkyReflection: color('#49171f'),
      uHaze: color('#65272c'), uFoam: color('#ab757a'),
      uSwashFoam: color('#F5F2EC'),
    },
    vertexShader: seaVertex,
    fragmentShader: seaFragment,
    transparent: true,
    toneMapped: false,
  });
  const sea = new T.Mesh(seaGeometry(), material);
  sea.name = '深红色海水';
  addCrimsonReflection(sea, sky);
  scene.add(sea);

  scene.fog = new T.FogExp2('#38161c', .017);
  scene.background = new T.Color('#321219');
  const key = new T.DirectionalLight('#d57881', 1.48);
  key.position.copy(sun).multiplyScalar(38);
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1536);
  Object.assign(key.shadow.camera, {
    left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 76,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -.00035;
  key.shadow.normalBias = .02;
  const skyFill = new T.HemisphereLight('#c5a4b1', '#854553', 1.04);
  scene.add(key, key.target, skyFill);

  const look = {
    sun, wind,
    fogBase: '#411923', fogWarm: '#672930',
    fogDensity: .047, fogFalloff: .17,
    layerH: [.35, 1.4, 4.8], layerAmt: [.39, .20, .085], layerScale: .043,
    sat: .95, exposure: .59, vignette: .63, grain: .008,
    lift: '#090309', gain: '#fff1f2',
  };
  return { sea, look };
}
