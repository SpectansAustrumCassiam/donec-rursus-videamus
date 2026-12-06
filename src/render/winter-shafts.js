import * as T from 'three';

// Adapted directional march from three-good-godrays (Casey Primozic, Zlib;
// original by N8python). This version uses the existing Three r180 shadow
// matrix, snow-scene mist profile, and an additive linear HDR output.
const resolutionScale = .25;
export const winterShaftSettings = Object.freeze({
  density: 1 / 64,
  maxDensity: .7,
  raymarchSteps: 60,
});

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const fragmentShader = /* glsl */ `
  #include <packing>

  varying vec2 vUv;
  uniform sampler2D sceneDepth, sunShadow;
  uniform mat4 cameraProjectionInverse, cameraWorld, lightMatrix;
  uniform vec3 sunDirection, sunColor, mistFocus;
  uniform vec2 shadowTexel;
  uniform float density, maxDensity, intensity;

  float phaseFunction(float cosine) {
    // A mild forward lobe makes the shafts strongest when looking toward the sun.
    const float g = .47;
    return (1. - g*g) / pow(1. + g*g - 2.*g*cosine, 1.5);
  }

  float visibilityAt(vec3 coordinate, vec2 offset) {
    float packedDepth = unpackRGBAToDepth(texture2D(sunShadow, coordinate.xy + offset));
    return smoothstep(-.00085, .00125, packedDepth - coordinate.z + .0007);
  }

  void main() {
    float rawDepth = texture2D(sceneDepth, vUv).r;
    vec4 viewEnd = cameraProjectionInverse * vec4(vUv*2. - 1., rawDepth*2. - 1., 1.);
    vec3 cameraOrigin = cameraWorld[3].xyz;
    vec3 worldOffset = mat3(cameraWorld) * (viewEnd.xyz / viewEnd.w);
    float surfaceDistance = length(worldOffset);
    vec3 direction = worldOffset / max(.001, surfaceDistance);

    // Clip the march to the orthographic shadow frustum, already in [0,1]^3.
    vec3 shadowOrigin = (lightMatrix * vec4(cameraOrigin, 1.)).xyz;
    vec3 shadowDirection = (lightMatrix * vec4(direction, 0.)).xyz;
    vec3 safeDirection = mix(vec3(.000001), shadowDirection, greaterThan(abs(shadowDirection), vec3(.000001)));
    vec3 sideA = -shadowOrigin / safeDirection;
    vec3 sideB = (1. - shadowOrigin) / safeDirection;
    vec3 lower = min(sideA, sideB);
    vec3 upper = max(sideA, sideB);
    float start = max(.14, max(lower.x, max(lower.y, lower.z)));
    float stop = min(min(surfaceDistance - .025, 56.), min(upper.x, min(upper.y, upper.z)));
    float distanceToFocus = dot(mistFocus - cameraOrigin, direction);
    start = max(start, distanceToFocus - 13.);
    stop = min(stop, distanceToFocus + 15.);
    // Skip rays which miss the small plume surrounding the maple completely.
    vec3 originAcross = cameraOrigin - mistFocus;
    originAcross -= sunDirection*dot(originAcross,sunDirection);
    vec3 rayAcross = direction-sunDirection*dot(direction,sunDirection);
    float closest = clamp(-dot(originAcross,rayAcross)/max(.00001,dot(rayAcross,rayAcross)),start,max(start,stop));
    vec3 closestPoint = originAcross + rayAcross*closest;
    if (dot(closestPoint,closestPoint) > 42.) stop = start;
    if (stop <= start) {
      gl_FragColor = vec4(0., 0., 0., surfaceDistance);
      return;
    }

    float ds = (stop - start) / float(RAYMARCH_STEPS);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    float accumulated = 0.;
    vec3 startPoint = cameraOrigin + direction * (start + ds*jitter);
    vec3 fromFocus = startPoint - mistFocus;
    vec3 shadow = shadowOrigin + shadowDirection * (start + ds*jitter);
    vec3 stepWorld = direction * ds;
    vec3 stepShadow = shadowDirection * ds;
    for (int i = 0; i < RAYMARCH_STEPS; ++i) {
      // Canopy-height suspended ice crystals; the concentration trails
      // toward the ground along the actual direction of incoming sunlight.
      float alongSun = dot(fromFocus, sunDirection);
      vec3 acrossSun = fromFocus - sunDirection * alongSun;
      float radial = dot(acrossSun, acrossSun);
      float mist = (1. - smoothstep(2.0, 42., radial)) *
        smoothstep(-15., -9., alongSun) * (1. - smoothstep(.9, 4., alongSun));
      mist *= smoothstep(-2.6, 1.15, fromFocus.y + mistFocus.y);
      if (mist > .001) {
        float lit = (visibilityAt(shadow, shadowTexel * vec2(-.82,.5)) +
                    visibilityAt(shadow, shadowTexel * vec2(.82,-.5))) * .5;
        // A light-space frost distribution breaks up uniform fill. Its bands
        // share the sun's axis and are still blocked by the actual canopy.
        float fine = .5+.5*sin(acrossSun.y*6.55+acrossSun.x*.67+
          sin(acrossSun.z*4.25+acrossSun.x*1.34)*1.12);
        float streak = .14 + 1.29*smoothstep(.52,.97,fine);
        accumulated += lit*lit * mist * streak;
      }
      fromFocus += stepWorld;
      shadow += stepShadow;
    }

    float inscatter = min(1. - exp(-accumulated * ds * density), maxDensity);
    float forward = phaseFunction(dot(direction, sunDirection));
    gl_FragColor = vec4(sunColor * inscatter * forward * intensity, surfaceDistance);
  }
`;

/**
 * Shade foreground mist with the same directional shadow map as the actual scene.
 * Output.rgb is an additive linear contribution; alpha stores surface distance.
 */
export function createWinterShafts(sunLight, {
  focus = new T.Vector3(4.85, 3.85, -3.8),
  strength = 1.17,
} = {}) {
  const target = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  target.texture.name = 'Winter directional light shafts';
  const { density, maxDensity, raymarchSteps } = winterShaftSettings;
  const uniforms = {
    sceneDepth: { value: null },
    sunShadow: { value: null },
    cameraProjectionInverse: { value: new T.Matrix4() },
    cameraWorld: { value: new T.Matrix4() },
    lightMatrix: { value: new T.Matrix4() },
    mistFocus: { value: focus.clone() },
    sunDirection: { value: new T.Vector3() },
    sunColor: { value: new T.Color() },
    shadowTexel: { value: new T.Vector2() },
    density: { value: density }, maxDensity: { value: maxDensity },
    intensity: { value: strength },
  };
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const material = new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    defines: { RAYMARCH_STEPS: raymarchSteps },
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const pass = new T.Mesh(geometry, material);
  pass.frustumCulled = false;
  const passCamera = new T.Camera();
  const lightTarget = new T.Vector3();

  return {
    render(renderer, camera, depthTexture, width, height) {
      const map = sunLight.shadow.map;
      if (!map?.texture || !depthTexture) return null;
      const w = Math.max(1, Math.ceil(width * resolutionScale));
      const h = Math.max(1, Math.ceil(height * resolutionScale));
      if (target.width !== w || target.height !== h) target.setSize(w, h);
      uniforms.sceneDepth.value = depthTexture;
      uniforms.sunShadow.value = map.texture;
      uniforms.cameraProjectionInverse.value.copy(camera.projectionMatrixInverse);
      uniforms.cameraWorld.value.copy(camera.matrixWorld);
      uniforms.lightMatrix.value.copy(sunLight.shadow.matrix);
      uniforms.shadowTexel.value.set(1 / map.width, 1 / map.height);
      sunLight.target.getWorldPosition(lightTarget);
      sunLight.getWorldPosition(uniforms.sunDirection.value).sub(lightTarget).normalize();
      uniforms.sunColor.value.copy(sunLight.color);
      uniforms.intensity.value = strength * Math.min(1.45, sunLight.intensity / 2.0);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(pass, passCamera);
      renderer.setRenderTarget(previous);
      return target.texture;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      target.dispose();
    },
  };
}
