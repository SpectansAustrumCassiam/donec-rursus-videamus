import * as T from 'three';

// Camera-facing instanced quads and moving volume wrap adapted from
// SnowSystemThreeJS src/snow.js (MIT, mohamedachrefelouafi).
// See THIRD-PARTY-LICENSES/SnowSystemThreeJS.txt.
const vertexShader = /* glsl */ `
  uniform float time, motion, viewportHeight;
  attribute vec3 aSeed;
  attribute float aRand;
  varying vec2 vUv;
  varying float vOpacity;
  varying float vDepth;

  void main() {
    const vec3 volume = vec3(46., 18., 46.);
    vec3 origin = cameraPosition - vec3(23., 6., 23.);
    float t = time * motion;
    float phase = aRand * 6.2831853 + t * mix(.63, 1.09, aRand);
    vec3 figureEight = vec3(sin(phase) * .075, 0., sin(phase * 2.) * .032);
    float fallSpeed = mix(.42, .79, aRand);
    vec3 wind = vec3(.10, -fallSpeed, -.04) * t;
    vec3 wrapped = mod(aSeed * volume + wind + figureEight - origin, volume);
    vec3 world = origin + wrapped;
    vec4 view = viewMatrix * vec4(world, 1.);
    float nearFade = smoothstep(.38, 1.28, -view.z);
    float farFade = 1. - smoothstep(15., 24., length(world - cameraPosition));
    float heightFade = smoothstep(0., .8, wrapped.y) *
      (1. - smoothstep(volume.y - .8, volume.y, wrapped.y));
    vDepth = -view.z;
    vOpacity = nearFade * farFade * heightFade * mix(.48, .75, aRand);
    vUv = uv;
    // Keep unusually close flakes small while retaining subpixel coverage in
    // the middle distance. This is a cap on the projected diameter, not a blur.
    float unitsPerPixel = 2. * max(vDepth, .01) / (projectionMatrix[1][1] * viewportHeight);
    float diameter = clamp(mix(.007, .022, aRand), unitsPerPixel * 1.35, unitsPerPixel * 3.0);
    view.xy += position.xy * diameter;
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  varying float vOpacity;
  varying float vDepth;

  void main() {
    float radius = length(vUv - .5) * 2.;
    float opacity = (1. - smoothstep(.51, .99, radius)) * vOpacity;
    if (opacity < .015) discard;
    vec3 snow = mix(vec3(.94, .96, .99), vec3(.83, .88, .93), smoothstep(4., 22., vDepth));
    gl_FragColor = vec4(snow, opacity);
  }
`;

export function createWinterFlakes({ reducedMotion = false } = {}) {
  const count = reducedMotion ? 12000 : 24000;
  const geometry = new T.InstancedBufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([
    -.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0,
  ], 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  const seeds = new Float32Array(count * 3);
  const variation = new Float32Array(count);
  let state = 121995;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  for (let i = 0; i < variation.length; i++) variation[i] = random();
  geometry.setAttribute('aSeed', new T.InstancedBufferAttribute(seeds, 3));
  geometry.setAttribute('aRand', new T.InstancedBufferAttribute(variation, 1));
  geometry.instanceCount = count;

  const time = { value: 0 };
  const viewportHeight = { value: 720 };
  const material = new T.ShaderMaterial({
    uniforms: { time, viewportHeight, motion: { value: reducedMotion ? .56 : 1 } },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Winter snowfall';
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  const viewport = new T.Vector4();
  mesh.onBeforeRender = renderer => {
    viewportHeight.value = Math.max(1, renderer.getCurrentViewport(viewport).w);
  };
  return { mesh, update(delta) { time.value += delta; } };
}
