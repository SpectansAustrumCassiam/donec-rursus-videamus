import * as T from 'three';

export const islandLight = {
  sun: new T.Vector3(0.36, 0.088, -1).normalize(),
  radius: 0.118,
  colors: ['#4f5876', '#a07f92', '#e39a78', '#f5a66e', '#6c5a74', '#f2b088', '#ffd9a8',
    '#214f60', '#71a5a3', '#d3e5d5'],
  fog: '#c49b8f', key: '#ffd198', fill: '#cbdfe7', bounce: '#b18b72',
};

export const crimsonLight = {
  sun: new T.Vector3(0.57, 0.093, -0.82).normalize(),
  radius: 0.113,
  colors: ['#34263f', '#814852', '#a84a56', '#d26b60', '#573145', '#db7a77', '#f99a7a',
    '#491e39', '#903d4d', '#d29a99'],
  fog: '#a25b68', key: '#ffc4bb', fill: '#e9ced9', bounce: '#a45b70',
};

export function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// 同一张可平铺的噪声图提供云层、碎浪和沙粒，各通道独立采样。
export function makeNoise() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const next = seeded(23573);
  const weights = [0.47, 0.265, 0.145, 0.077, 0.043];
  for (let channel = 0; channel < 2; channel++) {
    const layer = new Float32Array(size * size);
    for (let octave = 0; octave < weights.length; octave++) {
      const n = 4 << octave;
      const lattice = Float32Array.from({ length: n * n }, next);
      for (let y = 0; y < size; y++) {
        const fy = y * n / size;
        const iy = Math.floor(fy), ny = (iy + 1) % n;
        let ty = fy - iy;
        ty = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x++) {
          const fx = x * n / size;
          const ix = Math.floor(fx), nx = (ix + 1) % n;
          let tx = fx - ix;
          tx = tx * tx * (3 - 2 * tx);
          const top = T.MathUtils.lerp(lattice[iy * n + ix], lattice[iy * n + nx], tx);
          const bottom = T.MathUtils.lerp(lattice[ny * n + ix], lattice[ny * n + nx], tx);
          layer[y * size + x] += T.MathUtils.lerp(top, bottom, ty) * weights[octave];
        }
      }
    }
    for (let i = 0; i < layer.length; i++) data[i * 4 + channel] = Math.round(layer[i] * 255);
  }
  for (let i = 0; i < size * size; i++) {
    data[i * 4 + 2] = Math.floor(256 * next());
    data[i * 4 + 3] = 255;
  }
  const texture = new T.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform sampler2D pat;
  uniform float time;
  uniform vec3 sun; uniform float radius;
  uniform vec3 paint[10];
  varying vec3 vDirection;
  void main() {
    vec3 rd = normalize(vDirection);
    float h = rd.y;
    float lon = atan(rd.x, -rd.z) / 6.2831853 + 0.5;
    float angle = distance(rd, sun);
    float toward = smoothstep(-0.45, 0.99, dot(rd.xz, sun.xz));
    vec3 horizon = mix(paint[2], paint[3], 0.57 * toward);
    vec3 col = mix(horizon, paint[1], smoothstep(-0.012, 0.32, h) * 0.88);
    col = mix(col, paint[0], smoothstep(0.13, 0.79, h));
    col = mix(col, paint[3], 0.55 * exp(-4.0 * angle));

    // 高空卷云沿风向拉长，下面的层积云保留翻卷的底缘和朝光的细边。
    vec2 high = rd.xz / max(0.13, h + 0.14);
    high = mat2(0.98, 0.19, -0.19, 0.98) * high * vec2(0.042, 0.19);
    vec2 curl = texture2D(pat, high * 0.45 + 0.2).rg - 0.5;
    float cirrus = texture2D(pat, high + curl * 0.28 + vec2(time * 0.00052, 0.23)).g;
    float filaments = texture2D(pat, high * vec2(1.65, 4.5) + curl * 0.12).r;
    cirrus = smoothstep(0.465, 0.635, cirrus * 0.78 + filaments * 0.22);
    col = mix(col, mix(paint[5], paint[6], 0.24),
      cirrus * smoothstep(0.055, 0.29, h) * 0.49);

    float disc = 1.0 - smoothstep(radius - 0.004, radius + 0.004, angle);
    col = mix(col, paint[3], 0.5 * exp(-7.0 * max(angle - radius, 0.0)));
    vec3 ember = mix(vec3(1.5, 0.36, 0.16), vec3(1.25, 0.13, 0.07), smoothstep(0.0, radius, angle));
    ember = mix(ember, vec3(1.25, 0.30, 0.20), smoothstep(0.05, -0.01, h) * 0.7);
    col = mix(col, ember, disc);

    vec2 p = vec2(lon * 3.0 + time * 0.00062, h * 1.52 + 0.29);
    vec2 warp = texture2D(pat, vec2(lon, h * 1.13) + vec2(0.13, 0.26)).rg - 0.5;
    p += warp * vec2(0.083, 0.31);
    vec2 field = texture2D(pat, p).rg;
    float fluff = texture2D(pat, p * 3.0 + 0.21).g;
    float cover = field.r * 0.77 + field.g * 0.13 + fluff * 0.10;
    float thickness = smoothstep(0.455, 0.595, cover);
    float broken = smoothstep(0.455, 0.525, cover);
    float opacity = broken * smoothstep(0.012, 0.065, h)
      * (1.0 - smoothstep(0.29, 0.69, h)) * 0.91;
    float below = texture2D(pat, p - vec2(0.004, 0.020)).r;
    float lightEdge = clamp((field.r - below) * 3.1 + (1.0 - thickness) * 0.65, 0.0, 1.0);
    vec3 shadow = mix(paint[4], paint[1], 0.19 + 0.25 * toward);
    vec3 rim = mix(paint[5], paint[6], 0.28 * toward);
    vec3 cloud = mix(shadow, rim, 0.12 + 0.81 * lightEdge);
    col = mix(col, cloud, opacity * (1.0 - 0.76 * disc));

    vec2 streak = vec2(lon * 4.0, h * 5.5 + 0.32);
    float distant = texture2D(pat, streak + warp * 0.10).g;
    float ledge = smoothstep(0.488, 0.595, distant) * smoothstep(0.004, 0.027, h)
      * (1.0 - smoothstep(0.08, 0.205, h));
    col = mix(col, mix(paint[4], paint[5], 0.49 + 0.24 * toward), ledge * 0.51 * (1.0 - disc * 0.54));
    // 极细的抖动防止大块暮色在八位显示屏上产生分层。
    col += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.0013;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

function seaGeometry() {
  const grid = new T.PlaneGeometry(2, 2, 104, 104);
  grid.rotateX(-Math.PI / 2);
  const points = grid.getAttribute('position');
  const project = (t) => t * 25 + Math.sign(t) * 1080 * Math.abs(t) ** 4.45;
  for (let i = 0; i < points.count; i++) {
    points.setXYZ(i, project(points.getX(i)), 0, project(points.getZ(i)));
  }
  grid.computeBoundingSphere();
  return grid;
}

const waterVertex = /* glsl */ `
  uniform float time;
  varying vec3 vWorld;
  void main() {
    vec3 p = position;
    float nearWave = 1.0 - smoothstep(25.0, 125.0, distance(p.xz, cameraPosition.xz));
    p.y += nearWave * (0.11 * sin(p.z * 0.42 + p.x * 0.19 - time * 0.95)
      + 0.05 * sin(p.z * 1.05 - p.x * 0.52 + time * 1.3));
    vWorld = p;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  uniform sampler2D pat;
  uniform float time;
  uniform vec3 sun;
  uniform vec3 paint[10];
  varying vec3 vWorld;
  COAST_DISTANCE
  float clamp01(float v) { return clamp(v, 0.0, 1.0); }
  void main() {
    vec2 p = vWorld.xz;
    vec3 V = normalize(cameraPosition - vWorld);
    float dist = distance(vWorld, cameraPosition);
    float detail = 1.0 - smoothstep(22.0, 132.0, dist);
    vec2 swellUV = vec2(p.x * 0.029 + p.y * 0.008, p.y * 0.071);
    vec2 roll = texture2D(pat, swellUV + vec2(0.0, -time * 0.011)).rg - 0.5;
    vec2 cap = texture2D(pat, vec2(p.x * 0.090 - p.y * 0.014, p.y * 0.225)
      + roll * 0.30 + vec2(-0.009, 0.035) * time).rg - 0.5;
    float a = p.y * 1.8 + p.x * 0.18 - time * 1.06 + roll.x * 5.6;
    float b = p.y * 3.81 - p.x * 0.48 + time * 1.33 + roll.y * 7.0;
    float nearLine = sin(a) * 0.043 + sin(b) * 0.026;
    vec3 N = normalize(vec3(roll.r * 0.34 + cap.r * 0.28 * detail,
       1.0, roll.g * 0.38 + (cap.g * 0.44 + nearLine) * detail));
    vec3 R = reflect(-V, N);
    float mirror = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.1);
    float aim = dot(normalize(-V.xz), normalize(sun.xz));
    float corridor = pow(max(0.0, aim), 49.0);
    vec3 reflected = mix(paint[1], paint[2], 0.28 + corridor * 0.49);
    float distanceMist = smoothstep(28.0, 380.0, dist);
    vec3 col = mix(paint[7], reflected, 0.045 + mirror * 0.17 + distanceMist * 0.27);
    col = mix(col, paint[8], clamp01((roll.y + 0.12) * 0.76 + cap.r * 0.24));
    float shortWave = texture2D(pat, vec2(p.x*.15,p.y*.44) + roll * .73 + vec2(-time*.021,time*.029)).r;
    float splinter = smoothstep(.36,.68,shortWave + .11*sin(a+roll.g*6.));
    col *= 0.89 + (roll.x + cap.y * detail) * 0.55 + .13 * splinter * (1.-distanceMist);
    float rate = max(0.0, dot(R, sun));
    float shine = pow(rate, 525.0);
    float broad = pow(rate, 32.0);
    float shards = smoothstep(-0.16, 0.22, cap.r + sin(a + cap.g * 8.0) * 0.16);
    col = mix(col, paint[3], broad * (0.06 + 0.19 * shards));
    col = mix(col, paint[6] * 1.13, shine * (0.31 + 0.46 * shards + 0.22 * splinter));
    float glitter = smoothstep(0.50, 0.74, shortWave + cap.g * 0.5 + 0.06 * sin(b));
    col += vec3(1.5, 0.42, 0.18) * pow(max(0.0, aim), 160.0) * (0.10 + 0.9 * glitter) * (0.35 + 0.65 * mirror);

    float shore = coastline(p);
    float shallows = smoothstep(-5.0, -0.10, shore);
    col = mix(col, paint[8], shallows * (0.22 + 0.25 * cap.g));
    float laceNoise = texture2D(pat, p * vec2(0.31, 0.47) + vec2(time * 0.018, 0.0)).g;
    float wash = 0.57 * sin(time * 0.58 + p.x * 0.30 - p.y * 0.16 + roll.y * 2.0);
    float roller = shore + 1.31 + wash + roll.x * 1.25 + cap.r * 0.72;
    float first = 1.0 - smoothstep(0.025, 0.235, abs(roller));
    float back = 1.0 - smoothstep(0.03, 0.20, abs(roller + 0.95 + cap.g * 0.9));
    float edge = 1.0 - smoothstep(0.05, 0.68, abs(shore + 0.16 + wash * 0.24));
    float web = smoothstep(0.41, 0.59, laceNoise + cap.g * 0.32);
    float foam = (first * (0.33 + web * 0.67) + back * web * 0.41 + edge * (0.32 + web * 0.46));
    col = mix(col, paint[9], clamp01(foam * 0.87));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export function addAtmosphere(scene, theme, noise, clock, distanceShader, beach) {
  const uniforms = {
    pat: { value: noise }, sun: { value: theme.sun }, radius: { value: theme.radius }, time: clock,
    paint: { value: theme.colors.map((hex) => new T.Color(hex)) },
  };
  const sky = new T.Mesh(new T.SphereGeometry(1, 44, 24), new T.ShaderMaterial({
    uniforms, vertexShader: skyVertex, fragmentShader: skyFragment,
    side: T.BackSide, depthTest: false, depthWrite: false,
  }));
  sky.name = '天光与低云';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
  const sea = new T.Mesh(seaGeometry(), new T.ShaderMaterial({
    uniforms, vertexShader: waterVertex,
    fragmentShader: waterFragment.replace('COAST_DISTANCE', distanceShader),
  }));
  sea.name = '潮水';
  scene.add(sea);
  scene.fog = new T.FogExp2(theme.fog, beach ? 0.011 : 0.009);
  scene.background = new T.Color(theme.fog);
  const key = new T.DirectionalLight(theme.key, beach ? 2.12 : 2.36);
  key.position.set(theme.sun.x * 29, 10.4, theme.sun.z * 29);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  const extent = beach ? 15 : 13.5;
  Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent,
    bottom: -extent, near: 1, far: 70 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.00045;
  key.shadow.normalBias = 0.02;
  const rimFill = new T.DirectionalLight(beach ? '#e4bbd1' : '#c7dbe6', beach ? 0.70 : 0.86);
  rimFill.position.set(-8, 7, 10);
  scene.add(key, key.target, rimFill, new T.HemisphereLight(theme.fill, theme.bounce, 1.32));
  return sea;
}
