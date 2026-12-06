import * as T from 'three';

// 每幕先画进 HDR 半浮点缓冲（4x MSAA + 深度纹理），再在一个全屏通道里完成：
// ① 解析式高度雾（空气透视）② 三层随风流动的雾片（按光程积分，水天交界处最浓）
// ③ 屏幕空间日光散射（弱，仅补太阳周围的光晕）④ ACES 色调映射 + 低饱和调色 + 暗角 + 抖动。
const fragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tColor, tDepth, tNoise, tClouds, tShafts;
  uniform mat4 uInvProj, uCamWorld;
  uniform vec3 uCamPos, uSun, uFogBase, uFogWarm, uRayColor, uLift, uGain;
  uniform vec3 uLayerH, uLayerAmt;
  uniform vec2 uSunUv, uWind;
  uniform float uRays, uFogDensity, uFogFalloff, uTime, uSat, uVignette, uGrain, uLayerScale;
  uniform bool uFilmic, uClouds, uShafts;
  varying vec2 vUv;
  // Keep the exposure per act rather than binding it to the renderer.
  #define toneMappingExposure uExposure
  #include <tonemapping_pars_fragment>
  #undef toneMappingExposure
  float hash(vec2 p){ vec3 t=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); t+=dot(t,t.yzx+33.33); return fract((t.x+t.y)*t.z); }
  float fbm(vec2 p){ return texture2D(tNoise,p).r*.62 + texture2D(tNoise,p*2.7+.31).g*.38; }
  vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
  void main(){
    vec3 col = texture2D(tColor, vUv).rgb;
    float depth = texture2D(tDepth, vUv).r;
    float dither = hash(gl_FragCoord.xy + fract(uTime*7.13)*91.7);
    bool sky = depth >= 0.999999;
    vec4 view = uInvProj * vec4(vUv*2.-1., (sky ? .5 : depth)*2.-1., 1.); view /= view.w;
    vec3 rd = normalize((uCamWorld * vec4(view.xyz, 1.)).xyz - uCamPos);
    float dist = sky ? 900. : length((uCamWorld * view).xyz - uCamPos);
    float s = max(dot(normalize(rd.xz + 1e-5), normalize(uSun.xz)), 0.);
    vec3 tint = mix(uFogBase, uFogWarm, pow(s, 4.) * .9 + .1 * s);
    float trans = 1.;
    if (!sky) {
      float k = uFogFalloff, fy = rd.y;
      float span = abs(fy) < 1e-4 ? dist : (1. - exp(-k * fy * dist)) / (k * fy);
      trans = exp(-uFogDensity * exp(-k * uCamPos.y) * span);
    }
    // 三层雾片：每层是一块有厚度的水平雾带，光程 = 厚度 / |rd.y|，噪声随风平移。
    for (int i = 0; i < 3; i++) {
      float h = uLayerH[i];
      float t = (h - uCamPos.y) / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
      if (t > 0. && t < dist) {
        vec2 p = (uCamPos + rd * t).xz;
        float sc = uLayerScale * (1. + float(i) * .6);
        float n = fbm(p * sc - uWind * uTime * (.012 + float(i) * .006));
        n = smoothstep(.30, .80, n);
        float path = min(.9 / max(abs(rd.y), .015), 60.);
        float near = smoothstep(.5, 6., t);
        trans *= exp(-uLayerAmt[i] * n * path * near * .05);
      }
    }
    col = mix(tint, col, trans);
    if (uRays > 0.) {
      const int N = 24;
      vec2 stepUv = (uSunUv - vUv) / float(N) * .9;
      vec2 uv = vUv + stepUv * dither; float w = 1., acc = 0.;
      for (int i = 0; i < N; i++) {
        float d = texture2D(tDepth, uv).r;
        vec3 c = texture2D(tColor, uv).rgb;
        acc += step(.999999, d) * min(max(c.r, max(c.g, c.b)), 3.) * w;
        w *= .94; uv += stepUv;
      }
      col += uRayColor * acc / float(N) * uRays;
    }
    // The optional winter passes are depth-clipped, linear and premultiplied.
    // Add them after the distant haze so the cloud banks retain their relief.
    if (uClouds && (sky || dist > 100.)) {
      vec4 clouds = texture2D(tClouds, vUv);
      col = col * (1. - clouds.a) + clouds.rgb;
    }
    if (uShafts) col += texture2D(tShafts, vUv).rgb;
    col = uFilmic ? ACESFilmicToneMapping(col) : aces(col * uExposure);
    float l = dot(col, vec3(.2126, .7152, .0722));
    col = mix(vec3(l), col, uSat);
    col = col * uGain + uLift * (1. - col);
    vec2 q = vUv - .5;
    col *= 1. - uVignette * dot(q, q) * 1.4;
    col = pow(max(col, 0.), vec3(1. / 2.2));
    col += (dither - .5) / 255. * 1.5 + (hash(gl_FragCoord.xy * 1.7 + uTime) - .5) * uGrain;
    gl_FragColor = vec4(col, 1.);
  }
`;

export const defaultLook = {
  sun: new T.Vector3(0, 1, 0), rays: 0, rayColor: '#ffffff', fogBase: '#808080', fogWarm: '#808080',
  fogDensity: 0, fogFalloff: 0.1, sat: 1, exposure: 1, vignette: 0.5, grain: 0.012, filmic: false,
  wind: new T.Vector2(0, 1), layerH: [0.4, 2.5, 9], layerAmt: [0, 0, 0], layerScale: 0.03,
  lift: '#000000', gain: '#ffffff',
};

export class Post {
  constructor(renderer, noise, { handheld = false } = {}) {
    this.renderer = renderer;
    this.target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: handheld ? 2 : 4,
      depthTexture: new T.DepthTexture(1, 1) });
    this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const v = (x) => ({ value: x });
    this.uniforms = {
      tColor: v(this.target.texture), tDepth: v(this.target.depthTexture), tNoise: v(noise),
      tClouds: v(null), tShafts: v(null), uClouds: v(false), uShafts: v(false),
      uInvProj: v(new T.Matrix4()), uCamWorld: v(new T.Matrix4()), uCamPos: v(new T.Vector3()),
      uSun: v(new T.Vector3()), uFogBase: v(new T.Color()), uFogWarm: v(new T.Color()),
      uRayColor: v(new T.Color()), uLift: v(new T.Color()), uGain: v(new T.Color()),
      uLayerH: v(new T.Vector3()), uLayerAmt: v(new T.Vector3()), uSunUv: v(new T.Vector2()),
      uWind: v(new T.Vector2()), uRays: v(0), uFogDensity: v(0), uFogFalloff: v(.1), uTime: v(0),
      uSat: v(1), uExposure: v(1), uVignette: v(.5), uGrain: v(.012), uLayerScale: v(.03), uFilmic: v(false),
    };
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
    this.quad = new T.Mesh(geometry, new T.ShaderMaterial({
      uniforms: this.uniforms, fragmentShader: fragment, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy,0.,1.); }',
    }));
    this.quad.frustumCulled = false;
    this.projected = new T.Vector3();
    this.forward = new T.Vector3();
  }

  setSize(width, height) {
    this.target.setSize(width, height);
  }

  render(scene, camera, look, time) {
    const u = this.uniforms, r = this.renderer, L = { ...defaultLook, ...look };
    r.setRenderTarget(this.target);
    r.render(scene, camera);
    r.setRenderTarget(null);
    const { depthTexture, width, height } = this.target;
    u.tClouds.value = L.clouds?.render(r, camera, depthTexture, width, height, time) ?? null;
    u.tShafts.value = L.shafts?.render(r, camera, depthTexture, width, height, time) ?? null;
    u.uClouds.value = u.tClouds.value !== null;
    u.uShafts.value = u.tShafts.value !== null;
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uCamPos.value.copy(camera.position);
    u.uSun.value.copy(L.sun);
    camera.getWorldDirection(this.forward);
    this.projected.copy(L.sun).multiplyScalar(500).add(camera.position).project(camera);
    u.uSunUv.value.set(this.projected.x * .5 + .5, this.projected.y * .5 + .5);
    u.uRays.value = L.rays * T.MathUtils.smoothstep(this.forward.dot(L.sun), 0.1, 0.7);
    u.uRayColor.value.set(L.rayColor); u.uFogBase.value.set(L.fogBase); u.uFogWarm.value.set(L.fogWarm);
    u.uLift.value.set(L.lift); u.uGain.value.set(L.gain);
    u.uFogDensity.value = L.fogDensity; u.uFogFalloff.value = L.fogFalloff;
    u.uLayerH.value.fromArray(L.layerH); u.uLayerAmt.value.fromArray(L.layerAmt); u.uLayerScale.value = L.layerScale;
    u.uWind.value.copy(L.wind);
    u.uSat.value = L.sat; u.uExposure.value = L.exposure; u.uFilmic.value = L.filmic;
    u.uVignette.value = L.vignette; u.uGrain.value = L.grain; u.uTime.value = time;
    r.render(this.quad, this.camera);
  }
}
