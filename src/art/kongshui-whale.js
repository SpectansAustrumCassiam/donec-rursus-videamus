// 《空水》远处若隐若现跃出水面的大鲸鱼轮廓（v7）：
// - 位置：距出生点 150–250m，方向随机且避开正前方瀑布线
// - 外观：简单光滑深灰蓝色鲸鱼大轮廓（无精细花纹），融入远雾若隐若现
// - 动作：每 40–80s 随机缓慢跃起一条弧线露出大半身子再扎回水里（全程 4–6s）；
//   入水处起一圈慢慢扩大的大涟漪与一点轻柔白水花

import * as T from 'three';

// 极简光滑鲸鱼大轮廓几何体（身长 ~26m，头朝 +Z，尾朝 -Z，无花纹细节）
function createWhaleSilhouetteGeometry() {
  const group = new T.Group();
  const mat = new T.ShaderMaterial({
    uniforms: {
      uFogColor: { value: new T.Color('#B59DA6') },
      uFade: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uFogColor;
      uniform float uFade;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      void main() {
        vec3 N = normalize(vNormal);
        vec3 L = normalize(vec3(0.4, 0.7, 0.5));
        float ndl = 0.45 + 0.55 * max(dot(N, L), 0.0);

        // 深灰蓝色无花纹轮廓
        vec3 whaleCol = pow(vec3(0.14, 0.19, 0.27), vec3(2.2)) * ndl;

        // 强烈远雾包裹，只显出一个淡淡的若隐若现巨影
        float dist = length(cameraPosition - vWorldPos);
        float mist = clamp(smoothstep(75.0, 240.0, dist) * 0.78 + 0.14, 0.0, 0.88);
        vec3 col = mix(whaleCol, uFogColor, mist);

        // 贴近水面处柔和隐入水下
        float submerge = smoothstep(-2.0, 1.8, vWorldPos.y);
        float alpha = submerge * uFade * 0.88;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
  });

  // 1. 光滑流线鲸身（26m 长，头厚圆、尾收细）
  const segLen = 28;
  const segRad = 18;
  const len = 26.0;
  const positions = [];
  const indices = [];
  for (let i = 0; i <= segLen; i++) {
    const s = i / segLen; // 0 头(+Z) -> 1 尾(-Z)
    const z = (0.5 - s) * len;
    let rx, ry, yOff;
    if (s < 0.25) {
      const t = s / 0.25;
      rx = Math.pow(t, 0.55) * 2.4;
      ry = Math.pow(t, 0.55) * 2.7;
      yOff = 0.2 * Math.sin(t * Math.PI * 0.5);
    } else {
      const t = (s - 0.25) / 0.75;
      rx = 2.4 * (1.0 - 0.84 * Math.pow(t, 1.2));
      ry = 2.7 * (1.0 - 0.86 * Math.pow(t, 1.25));
      yOff = 0.2 * (1.0 - t) - 0.5 * t * t;
    }
    for (let j = 0; j <= segRad; j++) {
      const a = (j / segRad) * Math.PI * 2;
      positions.push(Math.sin(a) * rx, yOff + Math.cos(a) * ry, z);
    }
  }
  for (let i = 0; i < segLen; i++) {
    for (let j = 0; j < segRad; j++) {
      const a = i * (segRad + 1) + j;
      const b = a + segRad + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const bodyGeo = new T.BufferGeometry();
  bodyGeo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  bodyGeo.setIndex(indices);
  bodyGeo.computeVertexNormals();
  group.add(new T.Mesh(bodyGeo, mat));

  // 2. 宽大水平尾鳍（Fluke）
  const flukeShape = new T.Shape();
  flukeShape.moveTo(0, 0.6);
  flukeShape.quadraticCurveTo(3.2, 0.2, 5.4, -2.0);
  flukeShape.quadraticCurveTo(2.4, -2.2, 0, -1.0);
  flukeShape.quadraticCurveTo(-2.4, -2.2, -5.4, -2.0);
  flukeShape.quadraticCurveTo(-3.2, 0.2, 0, 0.6);
  const flukeGeo = new T.ShapeGeometry(flukeShape, 8);
  flukeGeo.rotateX(Math.PI / 2);
  const fluke = new T.Mesh(flukeGeo, mat);
  fluke.position.set(0, -0.45, -len * 0.49);
  group.add(fluke);

  // 3. 左右长胸鳍
  const flipShape = new T.Shape();
  flipShape.moveTo(0, 0);
  flipShape.quadraticCurveTo(2.8, -0.6, 5.2, -2.2);
  flipShape.quadraticCurveTo(3.2, -2.9, 0.6, -1.4);
  flipShape.closePath();
  const flipGeo = new T.ShapeGeometry(flipShape, 6);
  flipGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const flip = new T.Mesh(flipGeo, mat);
    flip.position.set(side * 1.9, -0.8, 3.8);
    flip.scale.x = side;
    flip.rotation.z = side * -0.25;
    group.add(flip);
  }

  return { group, mat };
}

// 入水大涟漪着色器（淡淡一圈向外扩大并消散）
const whaleRingVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const whaleRingFragment = /* glsl */ `
  precision highp float;
  uniform float uProgress; // 0..1
  uniform float uAlpha;
  varying vec2 vUv;

  void main() {
    if (uAlpha <= 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ringR = 0.12 + uProgress * 0.82;
    float ring1 = exp(-pow((r - ringR) / 0.045, 2.0));
    float ring2 = exp(-pow((r - max(0.0, ringR - 0.11)) / 0.035, 2.0)) * 0.55;
    float a = (ring1 + ring2) * uAlpha * (1.0 - smoothstep(0.65, 1.0, uProgress)) * 0.36;
    if (a < 0.004) discard;

    vec3 col = pow(vec3(0.76, 0.84, 0.89), vec3(2.2));
    gl_FragColor = vec4(col, a);
  }
`;

export function createKongshuiWhale(scene) {
  const root = new T.Group();
  root.name = '远处雾中大鲸鱼';

  const { group: whaleMesh, mat: whaleMat } = createWhaleSilhouetteGeometry();
  whaleMesh.visible = false;
  root.add(whaleMesh);

  // 入水处大涟漪平面（直径 56m）
  const ringGeo = new T.PlaneGeometry(56, 56);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new T.ShaderMaterial({
    uniforms: { uProgress: { value: 0 }, uAlpha: { value: 0 } },
    vertexShader: whaleRingVertex,
    fragmentShader: whaleRingFragment,
    transparent: true,
    depthWrite: false,
  });
  const ringMesh = new T.Mesh(ringGeo, ringMat);
  ringMesh.position.y = 0.06;
  ringMesh.visible = false;
  ringMesh.renderOrder = 2;
  root.add(ringMesh);

  // 入水处轻柔白水花（180 颗淡雾水花）
  const SPLASH_N = 180;
  const spPos = new Float32Array(SPLASH_N * 3);
  const spVel = new Float32Array(SPLASH_N * 3);
  const spGeo = new T.BufferGeometry();
  spGeo.setAttribute('position', new T.BufferAttribute(spPos, 3));
  const spMat = new T.PointsMaterial({
    color: '#BFD4E2',
    size: 2.4,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const splashPoints = new T.Points(spGeo, spMat);
  splashPoints.visible = false;
  splashPoints.frustumCulled = false;
  splashPoints.renderOrder = 4;
  root.add(splashPoints);

  scene.add(root);

  let state = 'waiting'; // 'waiting' | 'breaching'
  // 首次跃起在 16–26s 之间方便观察，之后每 40–80s 随机跃起一次
  let cooldown = 16 + Math.random() * 10;
  let breachAge = 0;
  let breachDur = 5.0;
  let heading = 0;
  const origin = new T.Vector3();

  let rippleActive = false;
  let rippleAge = 0;
  let splashActive = false;
  let splashAge = 0;
  let splashTriggered = false;

  function triggerSplashAt(x, z) {
    rippleActive = true;
    rippleAge = 0;
    ringMesh.position.set(x, 0.06, z);
    ringMesh.visible = true;

    splashActive = true;
    splashAge = 0;
    splashPoints.visible = true;
    for (let i = 0; i < SPLASH_N; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 6.5;
      spPos[i * 3]     = x + (Math.random() - 0.5) * 6.0;
      spPos[i * 3 + 1] = 0.2;
      spPos[i * 3 + 2] = z + (Math.random() - 0.5) * 6.0;
      spVel[i * 3]     = Math.cos(a) * spd;
      spVel[i * 3 + 1] = 4.5 + Math.random() * 6.5;
      spVel[i * 3 + 2] = Math.sin(a) * spd;
    }
    spGeo.attributes.position.needsUpdate = true;
  }

  function startBreach(playerPos) {
    state = 'breaching';
    breachAge = 0;
    breachDur = 4.2 + Math.random() * 1.8; // 全程 4–6 秒
    splashTriggered = false;

    // 距离出生点/玩家 150–250m，随机方向但避开正前方瀑布线（±32° 以外）
    const dist = 155 + Math.random() * 90;
    const side = Math.random() < 0.5 ? 1 : -1;
    // 以 -Z（瀑布方向）为 0，偏转 38°..150°
    const offsetAngle = side * T.MathUtils.degToRad(38 + Math.random() * 112);
    origin.set(
      playerPos.x + Math.sin(offsetAngle) * dist,
      0,
      playerPos.z - Math.cos(offsetAngle) * dist
    );
    // 鲸鱼横向掠过玩家视野，剪影最清晰
    heading = offsetAngle + side * (Math.PI * 0.5);
    whaleMesh.visible = true;
  }

  function update(delta, playerPos, cycle = 0) {
    // 远雾颜色同步天空地平线
    const deepen = cycle * 0.30;
    whaleMat.uniforms.uFogColor.value.setRGB(
      T.MathUtils.lerp(0.58, 0.40, deepen),
      T.MathUtils.lerp(0.41, 0.29, deepen),
      T.MathUtils.lerp(0.45, 0.32, deepen)
    );

    if (state === 'waiting') {
      cooldown -= delta;
      if (cooldown <= 0) startBreach(playerPos);
    } else if (state === 'breaching') {
      breachAge += delta;
      const u = Math.min(1, breachAge / breachDur);

      // 抛物线缓慢跃起弧线（跨度 ~34m，最高露出 ~11.5m 大半个身子，再扎回水里）
      const horiz = (u - 0.5) * 34.0;
      const peakY = 11.5;
      const y = -7.0 + Math.sin(u * Math.PI) * (peakY + 7.0);
      const pitch = Math.cos(u * Math.PI) * 0.72; // 跃起抬头 -> 顶点平 -> 扎水低头
      const roll = Math.sin(u * Math.PI) * 0.28;

      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      whaleMesh.position.set(origin.x + fx * horiz, y, origin.z + fz * horiz);
      whaleMesh.rotation.order = 'YXZ';
      whaleMesh.rotation.set(-pitch, heading, roll);
      whaleMat.uniforms.uFade.value = Math.sin(u * Math.PI);

      // 扎回水里瞬间触发大涟漪和一点轻白水花
      if (!splashTriggered && u >= 0.76) {
        splashTriggered = true;
        triggerSplashAt(whaleMesh.position.x, whaleMesh.position.z);
      }

      if (u >= 1) {
        state = 'waiting';
        whaleMesh.visible = false;
        cooldown = 40 + Math.random() * 40; // 每 40–80 秒随机跃起
      }
    }

    if (rippleActive) {
      rippleAge += delta;
      const ru = rippleAge / 7.5;
      if (ru >= 1) {
        rippleActive = false;
        ringMesh.visible = false;
      } else {
        ringMat.uniforms.uProgress.value = ru;
        ringMat.uniforms.uAlpha.value = Math.sin(Math.min(1, ru * 4.0) * Math.PI * 0.5);
      }
    }

    if (splashActive) {
      splashAge += delta;
      const su = splashAge / 2.2;
      if (su >= 1) {
        splashActive = false;
        splashPoints.visible = false;
      } else {
        for (let i = 0; i < SPLASH_N; i++) {
          spPos[i * 3]     += spVel[i * 3] * delta;
          spPos[i * 3 + 1] += spVel[i * 3 + 1] * delta;
          spPos[i * 3 + 2] += spVel[i * 3 + 2] * delta;
          spVel[i * 3 + 1] -= 9.8 * delta;
          if (spPos[i * 3 + 1] < 0.05) spPos[i * 3 + 1] = 0.05;
        }
        spGeo.attributes.position.needsUpdate = true;
        spMat.opacity = (1.0 - su) * 0.34;
      }
    }
  }

  return {
    root,
    triggerBreach: (playerPos) => startBreach(playerPos),
    update,
  };
}
