// 终幕《岸》v2：写实暖桃暮色天空与多层蕾丝白浪海面
// 完整融合 StarKnightt/ocean-drive (MIT) 双层微法线与涌浪、aiimpl/reality-js (MIT) 双层交替蕾丝白沫、
// achrefelouafi/WaterThreeJS (MIT) 湿润岸线过渡与天空菲涅尔反射。

import * as T from 'three';

// 右侧大海（x > anShoreX(z)）、左侧沙滩（x < anShoreX(z)）
export function anShoreX(z) {
  return 3.4 + 0.14 * z + 0.85 * Math.sin(z * 0.15 + 0.45) + 0.28 * Math.cos(z * 0.39);
}

// 正值在沙滩陆地，负值在海水中
export function anShoreDistance(x, z) {
  return (anShoreX(z) - x) * 0.96;
}

export const anCoastlineShader = /* glsl */ `
  float coastline(vec2 p) {
    float sx = 3.4 + 0.14 * p.y + 0.85 * sin(p.y * 0.15 + 0.45) + 0.28 * cos(p.y * 0.39);
    return (sx - p.x) * 0.96;
  }
`;

export const anSwashShader = /* glsl */ `
  const float AN_SWASH_PERIOD = 8.6;
  const float AN_SWASH_LIMIT = 4.8;
  const float AN_BEACH_SLOPE = 0.082;

  float anSwashHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float anSwashNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3. - 2. * f);
    return mix(
      mix(anSwashHash(i), anSwashHash(i + vec2(1., 0.)), u.x),
      mix(anSwashHash(i + vec2(0., 1.)), anSwashHash(i + vec2(1., 1.)), u.x),
      u.y
    );
  }

  // 返回 vec4(浪缘推上岸距离 runup, 当前点水深 depth, 湿润度 moisture, 涨退相位 phase)
  vec4 anSwashAt(vec2 p, float t, float shoreDist) {
    float along = p.y;
    float offset = (anSwashNoise(vec2(along * 0.17, 3.1)) - 0.5) * 1.5
      + (anSwashNoise(vec2(along * 0.51 + 7.0, 11.4)) - 0.5) * 0.55;
    float tt = fract((t + offset) / AN_SWASH_PERIOD) * AN_SWASH_PERIOD;
    float up = smoothstep(0.0, 2.35, tt);
    float down = 1.0 - smoothstep(2.35, 8.35, tt);
    float pulse = up * down;
    float swell2 = 0.22 + 0.22 * sin(t * 0.33 + along * 0.13);
    float runup = 0.55 + (2.55 + swell2 * 0.85) * pulse;
    float behind = runup - shoreDist;
    float depth = max(0.0, behind) * AN_BEACH_SLOPE;
    float wetBand = 1.0 - smoothstep(1.3, 4.5, shoreDist - swell2 * 0.45);
    float moisture = clamp(max(smoothstep(-0.15, 0.85, behind), wetBand * 0.90), 0.0, 1.0);
    float phase = tt < 2.35 ? 1.0 : -1.0;
    return vec4(runup, depth, moisture, phase);
  }
`;

// 从噪声图烘焙两层独立微法线贴图（同第二幕写实海面管线，让近景水波极其真实）
function buildMicroNormals(noise) {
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
  const tex = new T.DataTexture(slopes, size, size);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const sunDirection = new T.Vector3(0.24, 0.165, -0.96).normalize();

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform vec3 uSun;
  varying vec3 vDir;

  void main() {
    vec3 ray = normalize(vDir);
    float h = max(ray.y, 0.0);
    float towardSun = max(dot(normalize(ray.xz + 1e-5), normalize(uSun.xz)), 0.0);
    float sunDot = max(dot(ray, uSun), 0.0);

    // 贴合图 1 的柔和暖桃暮霞（低饱和灰粉紫天顶 -> 暖桃杏中天 -> 浅暖金雾地平线）
    vec3 zenithCol  = vec3(0.42, 0.32, 0.35);
    vec3 midCol     = vec3(0.82, 0.51, 0.41);
    vec3 horizonCol = vec3(0.95, 0.72, 0.56);
    vec3 coolSide   = vec3(0.50, 0.40, 0.43);

    vec3 horizon = mix(coolSide, horizonCol, 0.45 + 0.55 * pow(towardSun, 1.55));
    vec3 col = mix(horizon, midCol, smoothstep(0.0, 0.22, h));
    col = mix(col, zenithCol, smoothstep(0.18, 0.74, h));

    // 雪景同款柔和明亮太阳圆盘 + 双层暖金日冕
    float corona = 0.35 * pow(sunDot, 22.0) + 0.82 * pow(sunDot, 148.0);
    float disc = smoothstep(0.99968, 0.99988, sunDot);
    float glowBroad = pow(sunDot, 5.0) * 0.24;
    col += vec3(1.30, 1.06, 0.75) * (corona + disc * 7.15) + vec3(1.0, 0.86, 0.70) * glowBroad;

    // 两层流动柔和暮云
    float lon = atan(ray.x, -ray.z) / 6.2831853 + 0.5;
    // A shift of five tiles is also whole tiles at the warp (0.6x) and
    // detail (2.8x) scales; wrapping every single tile jumps those layers.
    float cloudDrift = mod(uTime / 90.0, 5.0);
    vec2 uv1 = vec2(lon * 4.5 - cloudDrift, h * 2.2 + 0.15);
    vec2 warp = (texture2D(uNoise, uv1 * 0.6 + 0.21).rg - 0.5) * vec2(0.055, 0.16);
    float broad = texture2D(uNoise, uv1 + warp).r;
    float fine  = texture2D(uNoise, uv1 * 2.8 + warp * 1.3 + 0.33).g;
    float bank  = smoothstep(0.43, 0.68, broad * 0.76 + fine * 0.24);
    float lower = texture2D(uNoise, uv1 + warp - vec2(0.004, 0.016)).r;
    float rim   = smoothstep(0.015, 0.085, broad - lower) * (1.0 - smoothstep(0.62, 0.86, bank));
    float mask  = smoothstep(0.02, 0.14, h) * (1.0 - smoothstep(0.52, 0.84, h));

    vec3 cloudShade = mix(vec3(0.50, 0.35, 0.36), vec3(0.96, 0.74, 0.58), 0.30 + 0.70 * pow(towardSun, 1.8));
    cloudShade += vec3(0.98, 0.76, 0.58) * rim * 0.32;
    col = mix(col, cloudShade, bank * mask * 0.62);

    // 海天交界暖杏雾带
    float haze = exp(-abs(ray.y) * 26.0);
    col = mix(col, mix(vec3(0.80, 0.57, 0.49), vec3(0.95, 0.76, 0.61), pow(towardSun, 1.8)), haze * 0.66);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const seaVertex = /* glsl */ `
  uniform float uTime;
  uniform vec4 uWaves[4];
  varying vec3 vWorld;
  varying vec3 vNormal;
  ${anCoastlineShader}
  ${anSwashShader}

  void main() {
    vec3 pos = position;
    vec2 p = pos.xz;
    float sd = coastline(p);
    float openSea = smoothstep(-0.25, 3.8, -sd);
    float dist = length(p - cameraPosition.xz);
    float amp = mix(0.20, 1.0, openSea) * (1.0 - smoothstep(45.0, 170.0, dist));
    float spatial = max(length(p - cameraPosition.xz) * 0.036, 0.22);

    vec2 slope = vec2(0.0);
    for (int i = 0; i < 4; i++) {
      vec4 w = uWaves[i];
      float k = 6.2831853 / w.z;
      float ph = dot(p, w.xy) * k - sqrt(9.81 * k) * uTime + float(i) * 1.83;
      float live = amp * (1.0 - smoothstep(0.25, 0.60, spatial / w.z));
      float span = w.w * live;
      float s = sin(ph), c = cos(ph);
      pos += vec3(c * w.x * 0.48, s, c * w.y * 0.48) * span;
      slope += w.xy * (span * k * c);
    }

    // 拍岸薄水膜精确贴合沙滩斜坡与微起伏（消除硬平面穿插）
    float sd2 = coastline(pos.xz);
    if (sd2 > -1.5 && sd2 < AN_SWASH_LIMIT) {
      vec4 film = anSwashAt(pos.xz, uTime, sd2);
      float undul = smoothstep(0.8, 5.0, max(sd2, 0.0))
        * (0.040 * sin(pos.x * 0.34 + pos.z * 0.24) + 0.022 * cos(pos.z * 0.48));
      float bed = sd2 >= 0.0 ? sd2 * AN_BEACH_SLOPE + undul : sd2 * 0.14;
      float wash = smoothstep(-1.45, -0.22, sd2);
      float behind = max(0.0, film.x - sd2);
      float sheetDepth = 0.004 + 0.012 * smoothstep(0.0, 1.4, behind);
      float filmY = bed + sheetDepth;
      pos.y = mix(pos.y, filmY, wash);
      if (sd2 > 0.0) pos.y = max(pos.y, bed + 0.002);
      slope *= mix(1.0, 0.18, wash);
    } else if (sd2 >= AN_SWASH_LIMIT) {
      pos.y = -0.5;
    }

    vWorld = pos;
    vNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const seaFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D uNormals;
  uniform float uTime;
  uniform vec3 uSun;
  varying vec3 vWorld;
  varying vec3 vNormal;
  ${anCoastlineShader}
  ${anSwashShader}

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
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return s;
  }

  // aiimpl/reality-js (MIT): 两层 2.2s 交替消融的真实蕾丝泡沫网（与第二幕同款高质量算法）
  float laceLayer(vec2 q, float cov, float t) {
    vec2 qs = vec2(q.x * 5.2, q.y * 5.8);
    vec2 qq = qs + 0.58 * vec2(fbm(qs * 0.5 + vec2(1.3, t * 0.35)), fbm(qs * 0.5 + vec2(8.1 - t * 0.3, 0.0))) - 0.29;
    qq += 0.14 * vec2(fbm(qq * 3.0 + vec2(0.0, t * 0.75)), fbm(qq * 3.0 + vec2(4.3 + t * 0.65, 0.0))) - 0.07;
    float n1 = fbm(qq * 1.6 + 5.0) * 0.65 + fbm(qq * 3.7 + 11.0) * 0.35;
    float r1 = 1.0 - abs(2.0 * n1 - 1.0);
    float n2 = fbm(qq * 3.1 + 17.0);
    float r2 = 1.0 - abs(2.0 * n2 - 1.0);
    float fz = vnoise(qq * 18.0) * 0.6 + vnoise(qq * 45.0) * 0.4 - 0.5;
    float w1 = 0.05 + 0.16 * cov, w2 = 0.04 + 0.12 * cov;
    float thread = max(
      smoothstep(1.0 - w1, 1.0 - w1 * 0.7, r1 + fz * 0.06),
      smoothstep(1.0 - w2, 1.0 - w2 * 0.7, r2 + fz * 0.06) * 0.85
    );
    float sheet = smoothstep(0.60 + (0.55 - cov) * 0.5 - 0.01, 0.60 + (0.55 - cov) * 0.5 + 0.02, fbm(qq * 1.2 + 2.0) * 0.6 + fbm(qq * 2.9 + 7.0) * 0.4 + fz * 0.05);
    float brk = smoothstep(0.62 - 0.45 * cov, 0.80 - 0.45 * cov, vnoise(qq * 2.2 + 7.0 + t * 0.2));
    return max(sheet, thread * mix(0.15, 1.0, brk)) * smoothstep(0.02, 0.12, cov);
  }

  float lace(vec2 q, float cov) {
    float f = 0.0;
    for (int k = 0; k < 2; k++) {
      float ph = uTime / 2.2 + float(k) * 0.5;
      float fr = fract(ph);
      float wk = 1.0 - abs(2.0 * fr - 1.0);
      vec2 off = hash22(vec2(floor(ph), float(k) * 7.3)) * 40.0;
      f = max(f, laceLayer(q + off, cov * smoothstep(0.0, 0.5, wk), uTime));
    }
    f *= 0.88 + 0.16 * vnoise(q * vec2(40.0, 55.0) + uTime * 0.5);
    return clamp(f * smoothstep(0.03, 0.28, cov), 0.0, 1.0);
  }

  // Distance is signed; GLSL pow(d, 2.0) is undefined when d < 0.
  float foamGaussian(float d) {
    return exp(-(d * d));
  }

  void main() {
    vec2 p = vWorld.xz;
    float sd = coastline(p);
    float filmMix = smoothstep(-1.35, -0.30, sd);
    vec4 film = vec4(0.0);
    if (sd > -1.5 && sd < AN_SWASH_LIMIT) film = anSwashAt(p, uTime, sd);
    float behind = film.x - sd;
    if (sd > 0.0 && (sd >= AN_SWASH_LIMIT || behind <= 0.0)) discard;

    vec3 eyeVec = cameraPosition - vWorld;
    float dist = max(length(eyeVec), 0.001);
    vec3 V = eyeVec / dist;
    float depth = max(0.0, -sd) * 0.16;

    // 双层独立流动微法线贴图（近处极其细腻的水面波光）
    vec2 a = texture2D(uNormals, p * vec2(0.24, 0.30) + vec2(-0.064, -0.022) * uTime).rg;
    vec2 b = texture2D(uNormals, p * vec2(0.45, 0.68) + vec2(-0.028, 0.036) * uTime).ba;
    vec2 ripples = (a + b - 1.0) * mix(0.055, 0.23, exp(-dist / 38.0)) * mix(1.0, 0.50, filmMix);
    vec3 N = normalize(vNormal + vec3(ripples.x, 0.0, ripples.y));

    float cosView = max(dot(V, N), 0.005);
    float fresnel = 0.025 + 0.975 * pow(1.0 - cosView, 4.8);

    // 真实深灰蓝近海色 + 浅水暖灰过渡
    vec3 deepCol    = vec3(0.16, 0.21, 0.26);
    vec3 shallowCol = vec3(0.29, 0.31, 0.33);
    vec3 waterTint  = mix(shallowCol, deepCol, smoothstep(0.08, 1.35, depth));

    // 天空暖桃暮霞镜面反射
    vec3 R = reflect(-V, N);
    float aroundSun = pow(max(dot(normalize(R.xz + 1e-5), normalize(uSun.xz)), 0.0), 4.0);
    vec3 skyRefl = mix(vec3(0.40, 0.34, 0.38), vec3(0.92, 0.67, 0.54), 0.26 + 0.64 * aroundSun);
    skyRefl *= mix(0.70, 1.12, smoothstep(-0.10, 0.22, R.y));

    float thickness = mix(max(depth + vWorld.y, 0.0), film.y, filmMix);
    vec3 col = mix(waterTint, skyRefl, fresnel * mix(0.48, 1.0, smoothstep(0.06, 0.75, thickness)));

    // 真实 GGX 风格的落日碎光路
    vec3 H = normalize(V + uSun);
    float ndh = max(dot(N, H), 0.0);
    float glint = pow(ndh, 140.0) * 0.95 + pow(ndh, 24.0) * 0.16;
    col += vec3(1.0, 0.80, 0.62) * glint * (1.0 - filmMix * 0.65);

    // 1. 拍岸蕾丝白沫带 + 浪头前缘细腻白边
    float shoreFoam = 0.0;
    if (filmMix > 0.01 && behind > 0.0 && behind < 2.8) {
      float inside = smoothstep(0.0, 0.05, behind) * (1.0 - smoothstep(1.1, 2.7, behind));
      float patchy = 0.55 + 0.85 * fbm(p * vec2(1.4, 0.9) + 7.0);
      float cov = clamp(inside * patchy * 0.92, 0.0, 1.0);
      vec2 fq = vec2(p.x - film.x * 0.75, p.y);
      float fm = lace(fq, cov);
      float edgeDist = behind + (vnoise(p * vec2(3.5, 2.5) + 3.0) - 0.5) * 0.06;
      float edgeGauss = foamGaussian((edgeDist - 0.04) / 0.055) * (0.72 + 0.28 * vnoise(p * vec2(24.0, 10.0)));
      fm = max(fm, smoothstep(0.30, 0.76, edgeGauss));
      shoreFoam = fm * smoothstep(0.0, 0.03, behind) * (1.0 - smoothstep(26.0, 74.0, dist));
    }

    // 2. 近海多道滚涌白浪（对应图 1 右侧层层推向沙滩的碎浪）
    float w1 = foamGaussian((sd + 3.6 + 0.75 * sin(p.y * 0.24 - uTime * 0.78)) / 0.52);
    float w2 = foamGaussian((sd + 8.4 + 1.10 * sin(p.y * 0.19 - uTime * 0.60 + 2.2)) / 0.72);
    float offFoam = (w1 * 0.82 + w2 * 0.52) * lace(p * 0.75 + vec2(uTime * 0.16, 0.0), 0.72);
    offFoam *= (1.0 - smoothstep(32.0, 96.0, dist));

    float totalFoam = clamp(max(shoreFoam, offFoam), 0.0, 1.0);
    // 远海融进暖桃暮雾
    float distFog = smoothstep(22.0, 150.0, dist);
    col = mix(col, vec3(0.82, 0.59, 0.50), distFog * 0.62);

    vec3 foamCol = vec3(0.95, 0.89, 0.85);
    float sheetAlpha = smoothstep(0.0, 0.42, behind) * mix(0.22, 0.64, smoothstep(0.0, 1.6, behind));
    float baseAlpha = mix(1.0, sheetAlpha, filmMix);
    float waterAlpha = baseAlpha * (1.0 - totalFoam);
    float finalAlpha = waterAlpha + totalFoam * 0.94;
    vec3 finalCol = (col * waterAlpha + foamCol * (totalFoam * 0.94)) / max(finalAlpha, 0.001);

    gl_FragColor = vec4(finalCol, finalAlpha);
  }
`;

function buildSeaGeometry() {
  const geo = new T.PlaneGeometry(2, 2, 180, 180);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const spread = (c) => c * 18 + Math.sign(c) * 185 * Math.abs(c) ** 3.6;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, spread(pos.getX(i)) + 16, 0, spread(pos.getZ(i)) - 8);
  }
  geo.computeBoundingSphere();
  return geo;
}

export function createAnSeaSky(scene, { noise, clock }) {
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 64, 32),
    new T.ShaderMaterial({
      name: 'An peach dusk sky',
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: {
        uNoise: { value: noise },
        uTime: clock,
        uSun: { value: sunDirection },
      },
      side: T.BackSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  );
  sky.name = '暖桃暮色海天';
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  const wave = (x, z, len, amp) => {
    const d = new T.Vector2(x, z).normalize();
    return new T.Vector4(d.x, d.y, len, amp);
  };
  const sea = new T.Mesh(
    buildSeaGeometry(),
    new T.ShaderMaterial({
      name: 'An realistic sea',
      vertexShader: seaVertex,
      fragmentShader: seaFragment,
      uniforms: {
        uNormals: { value: buildMicroNormals(noise) },
        uTime: clock,
        uSun: { value: sunDirection },
        uWaves: {
          value: [
            wave(-0.92, 0.38, 7.8, 0.115),
            wave(-0.84, -0.54, 4.8, 0.060),
            wave(-0.95, 0.28, 2.9, 0.030),
            wave(-0.76, 0.64, 1.6, 0.014),
          ],
        },
      },
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  sea.name = '写实暮色白浪海面';
  sea.renderOrder = 2;
  scene.add(sea);

  scene.background = new T.Color('#d28d77');
  scene.fog = new T.FogExp2('#c48472', 0.010);

  const keyLight = new T.DirectionalLight('#ffcaa3', 1.72);
  keyLight.position.copy(sunDirection).multiplyScalar(48);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1536, 1536);
  Object.assign(keyLight.shadow.camera, {
    left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 96,
  });
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.025;

  const hemiLight = new T.HemisphereLight('#f2b99e', '#564d4b', 1.08);
  scene.add(keyLight, keyLight.target, hemiLight);

  const look = {
    sun: sunDirection,
    rays: 0.12,
    rayColor: '#ffd4ae',
    fogBase: '#be8376',
    fogWarm: '#ebae8e',
    fogDensity: 0.013,
    fogFalloff: 0.14,
    layerH: [0.5, 2.2, 7.0],
    layerAmt: [0, 0, 0],
    layerScale: 0.028,
    wind: new T.Vector2(-0.85, 0.45),
    sat: 0.98,
    exposure: 0.96,
    vignette: 0.26,
    grain: 0.006,
    filmic: true,
    lift: '#080506',
    gain: '#fff6ee',
  };

  return { sky, sea, look, sun: sunDirection };
}
