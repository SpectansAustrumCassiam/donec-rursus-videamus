import * as T from 'three';
import { addWater } from './water.js';
import { addIslandPlants } from './island-plants.js';
import { buildRidge } from './island-ridge.js';
import { addIslandReliefs } from './island-reliefs.js';

// Preserve the approved ribbon on the water while casting shadows from the visible sun.
const WATER_SUN = new T.Vector3(.30, .004, -.95).normalize();
const SUN = new T.Vector3(WATER_SUN.x, .043, WATER_SUN.z).normalize();
const WIND = new T.Vector2(.62, .78).normalize();
const CLOUD_PERIOD = 60;
const GLOW_PERIOD = 4;
const SKY_COLOR_PERIOD = 180;
const cycleAngle = (time, period) => (time % period) / period * Math.PI * 2;
const WATER_PALETTE = { zenith: '#263470', horizon: '#526a9f', warm: '#59638e' };
const SKY_PALETTE = {
  zenith: '#9b6886',
  middle: '#cb8c93',
  horizon: '#e6a88c',
  warm: '#ffcb83',
  highCloud: '#876782',
  cloudShadow: '#78455b',
  cloudLit: '#cf674c',
  cloudRim: '#ffc18a',
};

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform sampler2D tNoise;
  uniform float uCloudPhase, uSunGlow, uSkyTint;
  uniform vec3 uSun, uZenith, uMiddle, uHorizon, uWarm;
  uniform vec3 uHighCloud, uCloudShadow, uCloudLit, uCloudRim;
  varying vec3 vDir;

  float cloudShape(vec2 p, vec2 drift) {
    // Integer repeat counts along the drift axis keep the layers seamless at wraparound.
    return .56 * texture2D(tNoise, p - drift).r
      + .25 * texture2D(tNoise, p * 2.31 + vec2(.24, .53) - drift * 2.).g
      + .13 * texture2D(tNoise, p * 5.1 + vec2(.69, .17) - drift * 5.).r
      + .06 * texture2D(tNoise, p * 11.6 + vec2(.17, .79) - drift * 12.).g;
  }

  void main() {
    vec3 ray = normalize(vDir);
    vec2 sunBearing = normalize(uSun.xz);
    float h = max(ray.y, 0.);
    float toward = max(dot(normalize(ray.xz + 1e-5), sunBearing), 0.);
    float sundown = pow(toward, 5.);
    vec3 tint = vec3(.015, -.018, .037) * uSkyTint;
    vec3 horizon = mix(uHorizon, uWarm, .23 + .77 * sundown) + tint;
    vec3 color = mix(horizon, uMiddle, smoothstep(.015, .27, h));
    color = mix(color, uZenith, smoothstep(.13, .67, h)) + tint * .45;

    // Both cloud layers drift along one horizontal axis through the repeating noise.
    vec2 drift = vec2(uCloudPhase, 0.);
    vec2 high = ray.xz / (h + .25) * vec2(.22, .62) + vec2(.21, .48);
    float veil = cloudShape(high, drift);
    float highCover = smoothstep(.43, .66, veil) * smoothstep(.035, .23, h);
    color = mix(color, mix(uHighCloud, uMiddle, sundown * .24), highCover * .66);

    // Lower orange cloud banks have separately lit rims and shaded interiors.
    vec2 low = ray.xz / (h + .14) * vec2(.21, .32) + vec2(.08, .43);
    vec2 bend = vec2(texture2D(tNoise, low * .86 - drift).g, texture2D(tNoise, low * .92 + .23 - drift).r) - .5;
    low += bend * .14;
    float fine = texture2D(tNoise, low * 14. + vec2(.73, .35) - drift * 14.).g;
    float bank = cloudShape(low, drift);
    float mass = bank + (fine - .5) * .075;
    float edge = max(0., bank - cloudShape(low + sunBearing * .029, drift));
    float body = smoothstep(.45, .578, mass);
    float cloudCover = body * smoothstep(.024, .108, h);
    float backlight = sundown * (1. - smoothstep(.11, .46, h) * .65);
    vec3 cloud = mix(uCloudShadow, uCloudLit, .23 + backlight * .64 - body * .17);
    float rim = smoothstep(.012, .089, edge) * (1. - smoothstep(.54, .66, mass));
    cloud = mix(cloud, uCloudRim, (.32 + .68 * sundown) * rim);
    color = mix(color, cloud, cloudCover * .91);

    // The bank of sea mist is dense at eye level and clears within a few degrees.
    float mist = exp(-abs(ray.y) * 31.);
    vec3 delta = ray - uSun;
    float glowDistance = dot(delta.xz, delta.xz) + delta.y * delta.y * .76;
    float horizonScatter = pow(toward, 170.);
    vec3 mistColor = horizon + vec3(.43, .20, .045) * horizonScatter;
    color = mix(color, mistColor, mist * .69);

    // A warm outer glow and a bright inner bloom soften the sun through the sea mist.
    float warmGlow = exp(-glowDistance / .0056);
    float hotGlow = exp(-glowDistance / .00094);
    float core = 1. - smoothstep(.008, .019, length(delta));
    float transmission = (1. - cloudCover * .75) * smoothstep(-.004, .002, ray.y);
    float lowGlow = exp(-dot(delta.xz, delta.xz) / .0018 - pow((ray.y - .018) / .042, 2.));
    vec3 halo = vec3(.54, .21, .027) * warmGlow
      + vec3(.38, .16, .021) * lowGlow
      + vec3(1.24, .78, .139) * hotGlow;
    color += (halo * uSunGlow + vec3(3.50, 2.66, .92) * core) * transmission;
    gl_FragColor = vec4(color, 1.);
  }
`;

function addSky(scene, noise, { cloudPhase, sunGlow, skyTint }) {
  const color = hex => ({ value: new T.Color(hex) });
  const material = new T.ShaderMaterial({
    uniforms: {
      tNoise: { value: noise }, uSun: { value: SUN },
      uCloudPhase: cloudPhase, uSunGlow: sunGlow, uSkyTint: skyTint,
      uZenith: color(SKY_PALETTE.zenith), uMiddle: color(SKY_PALETTE.middle),
      uHorizon: color(SKY_PALETTE.horizon), uWarm: color(SKY_PALETTE.warm),
      uHighCloud: color(SKY_PALETTE.highCloud), uCloudShadow: color(SKY_PALETTE.cloudShadow),
      uCloudLit: color(SKY_PALETTE.cloudLit), uCloudRim: color(SKY_PALETTE.cloudRim),
    },
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: T.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const sky = new T.Mesh(new T.SphereGeometry(1, 64, 32), material);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.name = '落日余晖';
  scene.add(sky);
}

export function buildIsland(scene, noise, reducedMotion = false) {
  const clock = { value: 0 };
  const cloudPhase = { value: 0 };
  const sunGlow = { value: 1 };
  const skyTint = { value: 0 };
  const ridge = buildRidge(scene, noise);
  addSky(scene, noise, { cloudPhase, sunGlow, skyTint });
  addWater(scene, { noise, clock, sun: WATER_SUN, sunGlow, wind: WIND, skyColors: WATER_PALETTE, rocks: ridge.rocks });
  addIslandPlants(scene, ridge, clock, WIND);
  const reliefHeight = addIslandReliefs(scene, ridge, noise, SUN);

  const sun = new T.DirectionalLight('#ffbb88', 2.85);
  sun.position.copy(SUN).multiplyScalar(42);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 82 });
  sun.shadow.bias = -.00032;
  sun.shadow.normalBias = .038;
  const ambientLight = new T.HemisphereLight('#d5bfc2', '#7f6b64', 1.65);
  scene.add(sun, sun.target, ambientLight);

  return {
    ...ridge,
    reliefHeight,
    constrain(position, previous) {
      // The walkable raised stone caps cover any rock hull directly below them.
      if (!Number.isFinite(reliefHeight(position.x, position.z))) ridge.constrain(position, previous);
    },
    look: {
      sun: SUN, fogBase: '#b48a83', fogWarm: '#e4b581',
      fogDensity: .0031, fogFalloff: .34, layerH: [.28, 1.65, 6.5],
      layerAmt: [.25, .13, .06], layerScale: .045, wind: WIND,
      filmic: true, sat: .98, exposure: 1.22, vignette: .34, lift: '#191513', gain: '#fff8ef', grain: .008,
    },
    update(delta) {
      clock.value += delta;
      if (reducedMotion) return;

      cloudPhase.value = (clock.value % CLOUD_PERIOD) / CLOUD_PERIOD;
      sunGlow.value = 1 - .05 * (1 - Math.cos(cycleAngle(clock.value, GLOW_PERIOD)));
      skyTint.value = .5 - .5 * Math.cos(cycleAngle(clock.value, SKY_COLOR_PERIOD));
    },
  };
}
