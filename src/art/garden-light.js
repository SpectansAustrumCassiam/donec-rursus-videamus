import * as T from 'three';

const skyVertex = /* glsl */ `
  varying vec3 vWorldPosition;
  void main() {
    vWorldPosition = (modelMatrix * vec4(position, 1.)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 horizon, ceiling;
  uniform float weatherTime;
  varying vec3 vWorldPosition;
  float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    vec2 w=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),w.x),mix(hash(i+vec2(0,1)),hash(i+1.),w.x),w.y);
  }
  // A softened projection limits compression at the horizon. Both layers
  // still sample in world metres, independently of the camera's motion.
  vec2 cloudPlane(vec3 ray, float altitude) {
    return cameraPosition.xz + ray.xz * ((altitude - cameraPosition.y) / (.29 + .76 * ray.y));
  }
  void main() {
    vec3 ray = normalize(vWorldPosition - cameraPosition);
    float aboveHorizon = smoothstep(.02, .37, ray.y);
    vec3 openSky = mix(horizon, ceiling, smoothstep(0., .65, ray.y) * .58);
    vec3 color = openSky;
    if (ray.y > .018) {
      // High stratus and lower banks drift in the same wind at different speeds.
      vec2 high = (cloudPlane(ray, 245.) - weatherTime * vec2(2.15,.72)) * vec2(.008,.012) + vec2(5.6,8.1);
      float veil = noise(high) * .72 + noise(high * 2.36 + 2.8) * .28;
      color = mix(openSky * 1.06, openSky * .72, smoothstep(.25,.64,veil));

      vec2 low = (cloudPlane(ray, 135.) - weatherTime * vec2(3.40,1.20)) * vec2(.013,.016) + vec2(9.3,3.7);
      low += vec2(.75,-.43) * (veil - .5);
      vec2 detail = mat2(.86,-.51,.51,.86) * low;
      float bank = noise(low) * .61 + noise(detail * 2.18 + 4.6) * .27 + noise(detail * 4.31 - 3.7) * .12;
      float cover = smoothstep(.28,.61,bank);
      float core = smoothstep(.41,.72,bank);
      vec3 edge = mix(horizon * .88, openSky * .73, aboveHorizon);
      vec3 underside = mix(edge, ceiling * .82, core);
      color = mix(openSky, mix(color, underside, cover * .94), aboveHorizon);
    }
    gl_FragColor = vec4(color,1.);
  }
`;

export function createGardenLight(scene, { reducedMotion = false } = {}) {
  const sun = new T.Vector3(.43, .41, .73).normalize();
  const daylight = new T.DirectionalLight('#bac8d5', .72);
  daylight.name = '园林阴天方向光';
  daylight.castShadow = true;
  daylight.target.position.set(0, 0, -18);
  daylight.position.copy(daylight.target.position).addScaledVector(sun, 110);
  daylight.shadow.mapSize.set(2048, 2048);
  Object.assign(daylight.shadow.camera, { left:-72, right:72, top:61, bottom:-61, near:.5, far:194 });
  daylight.shadow.camera.updateProjectionMatrix();
  daylight.shadow.bias = -.0005;
  daylight.shadow.normalBias = .033;
  daylight.shadow.radius = 4;
  daylight.shadow.intensity = .55;
  const skyFill = new T.HemisphereLight('#879fb9', '#495747', .95);
  const diffuse = new T.AmbientLight('#a1adc1', .34);
  const clock = { value: 0 };
  const sky = new T.Mesh(new T.SphereGeometry(460, 36, 24), new T.ShaderMaterial({
    uniforms: { horizon: { value: new T.Color('#81929e') }, ceiling: { value: new T.Color('#3d536b') }, weatherTime: clock },
    vertexShader: skyVertex, fragmentShader: skyFragment, side: T.BackSide,
    depthWrite: false, toneMapped: false,
  }));
  sky.name = '灰蓝雨云';
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky, skyFill, diffuse, daylight, daylight.target);

  return {
    look: {
      sun, fogBase:'#738492', fogWarm:'#778897', fogDensity:.0145, fogFalloff:.060,
      layerH:[.6,2.2,5.6], layerAmt:[.032,.022,.006], layerScale:.059,
      wind:new T.Vector2(.64,.25), sat:.83, exposure:1.02, filmic:true, vignette:.18, grain:reducedMotion ? 0 : .0014,
    },
    update(delta) { if (!reducedMotion) clock.value += delta; },
  };
}
