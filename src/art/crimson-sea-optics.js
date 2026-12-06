import * as T from 'three';

// Ultra-Water OceanSurface.js, MIT: GGX, Poisson glints and premultiplied planar reflection.
export const crimsonSeaOptics = /* glsl */ `
  uniform sampler2D uReflection;
  uniform mat4 uReflMatrix;
  uniform vec3 uSunColor;

  float poisson(float mean, float u) {
    if (mean > 6.) return max(0., mean + sqrt(mean) * log(u / (1. - u)) / 1.702);
    float p = exp(-mean), cdf = p, n = 0.;
    for (int k = 0; k < 14; k++) {
      if (u <= cdf) break;
      n += 1.;
      p *= mean / n;
      cdf += p;
    }
    return n;
  }

  float waterRoughness(vec3 normal) {
    vec3 dx = dFdx(normal), dy = dFdy(normal);
    float geometricVariance = min(.25 * (dot(dx, dx) + dot(dy, dy)), .18);
    return sqrt(.02 * .02 + geometricVariance);
  }

  vec3 terrainReflection(vec3 sky, vec3 surface, vec3 normal, float roughness, float distanceToEye) {
    vec3 viewPoint = (viewMatrix * vec4(surface, 1.)).xyz;
    vec3 projected = mat3(viewMatrix) * vec3(normal.x, 0., normal.z);
    vec2 normalOffset = projected.xy - viewPoint.xy / min(viewPoint.z, -.001) * projected.z;
    vec4 projectedPlane = uReflMatrix * vec4(surface.x, 0., surface.z, 1.);
    vec2 uv = projectedPlane.xy / max(projectedPlane.w, .001) + normalOffset * .04 / max(1., distanceToEye * .01);
    vec4 planar = textureLod(uReflection, clamp(uv, 0., 1.), clamp(log2(roughness * 300.), 0., 6.));
    float edge = min(min(uv.x, uv.y), min(1. - uv.x, 1. - uv.y));
    planar *= smoothstep(0., .018, edge);
    return sky * (1. - planar.a) + planar.rgb;
  }

  vec3 reflectedSun(vec2 p, vec3 normal, vec3 V, float noV, float roughness, float thickness,
                   float distanceToEye, vec2 footprint) {
    const float F0 = .02;
    const float WATER_PI = 3.14159265359;
    float a = max(roughness, .015), a2 = a * a;
    vec3 H = normalize(uSun + V);
    float noH = max(dot(normal, H), 0.);
    float vDotH = max(dot(V, H), 0.);
    float nl = max(dot(normal, uSun), 0.);
    float dd = noH * noH * (a2 - 1.) + 1.;
    float D = a2 / (WATER_PI * dd * dd);
    float visibility = .5 / (nl * sqrt(noV * noV * (1. - a2) + a2)
      + noV * sqrt(nl * nl * (1. - a2) + a2) + 1e-5);
    float fresnel = F0 + (1. - F0) * pow(1. - vDotH, 5.);
    vec3 spec = uSunColor * (WATER_PI * D * visibility * fresnel * nl);
    if (dot(spec, vec3(1.)) > .02) {
      const float facetDensity = 2e4;
      float level = log2(max(max(footprint.x, footprint.y), 1e-3)) + 1.;
      float baseLevel = floor(level);
      float expected = facetDensity * D * noH * 6.8e-5 / (4. * max(vDotH, .05));
      float facets = 0.;
      for (int j = 0; j < 2; j++) {
        float l = baseLevel + float(j), size = exp2(l);
        vec2 cell = floor(p / size);
        float mean = expected * size * size;
        float t = uTime * 3. + hash12(cell + l * 17.17) * 64.;
        float tick = floor(t);
        float first = poisson(mean, clamp(hash12(cell * 1.31 + tick * 3.7), 1e-4, .9999));
        float second = poisson(mean, clamp(hash12(cell * 1.31 + (tick + 1.) * 3.7), 1e-4, .9999));
        float weight = j == 0 ? 1. - fract(level) : fract(level);
        facets += weight * min(mix(first, second, smoothstep(0., 1., fract(t))) / max(mean, 1e-4), 30.);
      }
      spec *= mix(1., facets, .60 * smoothstep(4., 30., distanceToEye) * smoothstep(.05, .30, thickness));
    }
    return spec;
  }
`;

// Ultra-Water PlanarReflection.js, MIT. The beach's sky is drawn separately, so alpha
// zero here falls through to the fixed sky reflection instead of including moving clouds.
export function addCrimsonReflection(sea, sky) {
  const reflection = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  });
  const camera = new T.PerspectiveCamera();
  const normal = new T.Vector3(0, 1, 0);
  const point = new T.Vector3(), eye = new T.Vector3();
  const rotation = new T.Matrix4(), transform = new T.Matrix4();
  const clipPlane = new T.Plane();
  const clip = new T.Vector4(), corner = new T.Vector4();
  const size = new T.Vector2(), clearColor = new T.Color();
  Object.assign(sea.material.uniforms, {
    uReflection: { value: reflection.texture },
    uReflMatrix: { value: transform },
  });
  sea.material.addEventListener('dispose', () => reflection.dispose());

  sea.onBeforeRender = (renderer, scene, view) => {
    eye.setFromMatrixPosition(view.matrixWorld);
    if (eye.y <= 0) return;
    const currentTarget = renderer.getRenderTarget();
    if (currentTarget) size.set(currentTarget.width, currentTarget.height);
    else renderer.getDrawingBufferSize(size);
    reflection.setSize(Math.max(1, Math.floor(size.x * .5)), Math.max(1, Math.floor(size.y * .5)));
    rotation.extractRotation(view.matrixWorld);
    point.set(0, 0, -1).applyMatrix4(rotation).add(eye).reflect(normal);
    camera.position.copy(eye).reflect(normal);
    camera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal);
    camera.lookAt(point);
    camera.far = view.far;
    camera.layers.mask = view.layers.mask;
    camera.updateMatrixWorld();
    camera.projectionMatrix.copy(view.projectionMatrix);
    transform.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1)
      .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);

    clipPlane.setFromNormalAndCoplanarPoint(normal, point.set(0, 0, 0)).applyMatrix4(camera.matrixWorldInverse);
    clip.set(clipPlane.normal.x, clipPlane.normal.y, clipPlane.normal.z, clipPlane.constant);
    const p = camera.projectionMatrix.elements;
    corner.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    clip.multiplyScalar(2 / clip.dot(corner));
    p[2] = clip.x;
    p[6] = clip.y;
    p[10] = clip.z + 1;
    p[14] = clip.w;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    renderer.getClearColor(clearColor);
    const clearAlpha = renderer.getClearAlpha();
    const background = scene.background;
    const skyVisible = sky.visible;
    const updateShadows = renderer.shadowMap.autoUpdate;
    const xrEnabled = renderer.xr.enabled;
    sea.visible = false;
    sky.visible = false;
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.xr.enabled = false;
    try {
      renderer.setRenderTarget(reflection);
      renderer.setClearColor(0, 0);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(currentTarget);
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.shadowMap.autoUpdate = updateShadows;
      renderer.xr.enabled = xrEnabled;
      scene.background = background;
      sky.visible = skyVisible;
      sea.visible = true;
    }
  };
}
