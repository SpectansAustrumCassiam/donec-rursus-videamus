// 终幕《岸》v2：写实烘焙湿润灰褐沙滩 + 零穿模礁石群 + 可进入的真实旧砖墙涂鸦老屋 + 远景海湾渔亭渔网
// - 彻底移除左侧硬墙，改为自然舒缓宽阔的海滩延展，出生点半径 6m 内零障碍物绝不卡墙
// - 沙地采用 512×512 烘焙沙面微凹凸/阴影遮蔽 + 矿物颗粒 + 湿沙暖桃镜面反射 + 狐狸湿沙脚印
// - 沙滩左侧高台搭建可自由走进去的破旧海边老屋（宽 2.6m 敞开大门洞），室内满墙高分辨率街头喷漆涂鸦

import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadOriginalModel, originalModels } from './source-gltf.js';
import { seeded } from './coast-atmosphere.js';
import { createCrimsonPawprints, crimsonPawprintRelief } from './crimson-pawprints.js';
import { anShoreX, anShoreDistance, anSwashShader } from './an-sea-sky.js';

const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b);
const TILE_METERS = 4.6;

// 可进入的街头涂鸦老屋中心位置（位于左侧平缓高台，大门洞朝向 +X 海滩方向）
export const HOUSE_CENTER = { x: -12.5, z: -2.0 };
// 涂鸦老屋旁侧开阔沙地的土豆树位置（与房屋保持充足间距绝不穿模，靠近显示“土豆树”）
export const POTATO_TREE_POS = { x: -3.2, z: 4.8 };
const HOUSE_W = 8.4; // X 深度
const HOUSE_D = 7.4; // Z 宽度
const HOUSE_H = 3.8; // 墙高
const WALL_T  = 0.34;
const DOOR_HALF_W = 1.7; // 宽 3.4m 敞开大门洞，狐狸进出极其顺畅且完整看到整面涂鸦墙

export function anGround(x, z) {
  const d = anShoreDistance(x, z);
  if (d < 0) return Math.max(-1.6, d * 0.14);

  // 自然舒缓的宽阔沙滩坡度（绝不出现陡墙）
  let y = 0.082 * Math.min(d, 11.0) + 0.028 * Math.max(0, d - 11.0);
  y += smooth(0.8, 5.0, d) * (0.040 * Math.sin(x * 0.34 + z * 0.24) + 0.022 * Math.cos(z * 0.48));

  // 老屋及门前小平台区域保持平缓平整（y ≈ 1.25m），进屋地板与门前无缝衔接
  const dx = Math.abs(x - HOUSE_CENTER.x);
  const dz = Math.abs(z - HOUSE_CENTER.z);
  const housePad = (1 - smooth(HOUSE_W * 0.5 + 1.0, HOUSE_W * 0.5 + 4.2, dx))
    * (1 - smooth(HOUSE_D * 0.5 + 1.0, HOUSE_D * 0.5 + 4.2, dz));
  y = T.MathUtils.lerp(y, 1.28, housePad);
  return y;
}

// 烘焙 512×512 真实沙面微凹凸法线、阴影遮蔽与矿物反光颗粒（同第二幕写实沙地管线）
function periodicNoise(size, cells, next) {
  const lattice = Float32Array.from({ length: cells * cells }, next);
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy), dy = fy - y0, sy = dy * dy * (3 - 2 * dy);
    const top = y0 * cells, bot = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx), dx = fx - x0, sx = dx * dx * (3 - 2 * dx);
      const x1 = (x0 + 1) % cells;
      const a = T.MathUtils.lerp(lattice[top + x0], lattice[top + x1], sx);
      const b = T.MathUtils.lerp(lattice[bot + x0], lattice[bot + x1], sx);
      values[y * size + x] = T.MathUtils.lerp(a, b, sy);
    }
  }
  return values;
}

function bakeSandDetail(sun) {
  const size = 512;
  const step = TILE_METERS / size;
  const next = seeded(7312);
  const relief = new Float32Array(size * size);
  for (const [cells, amp] of [[6, 0.015], [14, 0.0075], [32, 0.0036], [84, 0.0016], [220, 0.0012]]) {
    const n = periodicNoise(size, cells, next);
    for (let i = 0; i < relief.length; i++) relief[i] += (n[i] - 0.5) * 2 * amp;
  }
  const grain = periodicNoise(size, 48, next);
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => relief[((y + size) % size) * size + (x + size) % size];
  const sunSpan = Math.hypot(sun.x, sun.z) || 1;
  const dx = (2 * sun.x) / sunSpan, dz = (2 * sun.z) / sunSpan;
  const rayRise = 2 * step * Math.max(0.055, sun.y / sunSpan);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x, off = idx * 4;
      const sx = (at(x + 1, y) - at(x - 1, y)) / (2 * step);
      const sz = (at(x, y + 1) - at(x, y - 1)) / (2 * step);
      let occ = 0;
      for (let s = 1; s <= 8; s++) {
        const h = at(Math.round(x + dx * s), Math.round(y + dz * s));
        occ = Math.max(occ, h - (relief[idx] + rayRise * s + 0.0004));
      }
      data[off] = Math.round(128 + 127 * T.MathUtils.clamp(sx, -1, 1));
      data[off + 1] = Math.round(128 + 127 * T.MathUtils.clamp(sz, -1, 1));
      data[off + 2] = Math.round(255 * (1 - T.MathUtils.smoothstep(occ, 0, 0.004)));
      data[off + 3] = Math.round(255 * (0.5 + (grain[idx] - 0.5) * 0.34 + (next() - 0.5) * 0.48));
    }
  }
  const tex = new T.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createAnSandMaterial(noise, clock, sun, pawprints) {
  const mat = new T.MeshStandardMaterial({
    color: '#7c6d60',
    roughness: 0.95,
    map: bakeSandDetail(sun),
  });
  mat.addEventListener('dispose', () => {
    pawprints.pages.dispose();
    pawprints.dents.dispose();
  });
  mat.customProgramCacheKey = () => 'an-realistic-sand-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSandNoise = { value: noise };
    shader.uniforms.uSandTime = clock;
    shader.uniforms.uSandSun = { value: sun };
    shader.uniforms.uPawPages = { value: pawprints.pages };
    shader.uniforms.uPawDents = { value: pawprints.dents };
    shader.uniforms.uPawLastContact = pawprints.lastContact;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float shoreDistance;
        varying vec3 vSandWorld;
        varying float vSandShore;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vSandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSandShore = shoreDistance;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uSandNoise;
        uniform float uSandTime;
        uniform vec3 uSandSun;
        varying vec3 vSandWorld;
        varying float vSandShore;
        ${crimsonPawprintRelief}
        ${anSwashShader}`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec2 p = vSandWorld.xz;
        vec2 pd = mat2(.8, .6, -.6, .8) * p;
        vec4 reliefA = texture2D(map, p / ${TILE_METERS.toFixed(2)});
        vec4 reliefB = texture2D(map, pd / ${(TILE_METERS * 0.71).toFixed(3)} + .31);
        vec2 broad = texture2D(uSandNoise, p * .055 + .31).rg;
        float moisture = anSwashAt(p, uSandTime, vSandShore).z;
        float damp = smoothstep(.04, .82, moisture);
        float wet = smoothstep(.22, .94, moisture);
        float glass = wet * (1. - smoothstep(.15, .75, vSandShore));
        float camDist = length(cameraPosition - vSandWorld);
        float grainNear = 1. - smoothstep(2.8, 9.0, camDist);
        float mineral = .64 * reliefA.a + .36 * reliefB.a;
        float grit = texture2D(map, pd / 2.1 + .57).a - .5;
        float grain = (mineral - .5) * 1.10 + grit * 1.55;

        diffuseColor.rgb *= (.78 + .42 * broad.r) * (1. + grain * grainNear * (1. - .72 * wet));
        diffuseColor.rgb *= mix(1., .80, damp);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.42, .38, .36), wet);
        diffuseColor.rgb *= mix(1., .80, glass);`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(.42, .30, glass), wet);`)
      .replace('#include <aomap_fragment>', /* glsl */ `
        #include <aomap_fragment>
        vec2 slope = ((reliefA.rg - .5) + mat2(.8, -.6, .6, .8) * (reliefB.rg - .5)) * .55;
        float reliefStrength = (1. - .3 * damp) * (1. - .72 * wet) * grainNear;
        float lit = mix(1., reliefA.b * reliefB.b, reliefStrength);
        vec2 reliefSlope = slope * reliefStrength;
        float printNear = (1. - smoothstep(4., 12., camDist)) * (1. - .52 * wet);
        float dent = 0.;
        if (printNear > .01 && uSandTime - uPawLastContact < 35.) {
          float h = pawDentHeight(p);
          if (h < 0.) {
            const float st = .0075;
            vec2 grad = vec2(
              pawDentHeight(p + vec2(st, 0.)) - pawDentHeight(p - vec2(st, 0.)),
              pawDentHeight(p + vec2(0., st)) - pawDentHeight(p - vec2(0., st))
            ) / (2. * st);
            reliefSlope += grad * printNear;
            dent = clamp(-h / .009, 0., 1.) * printNear;
          }
        }
        vec3 flatNormal = normalize((vec4(normal, 0.) * viewMatrix).xyz);
        vec3 detailNormal = normalize(flatNormal + vec3(-reliefSlope.x, 0., -reliefSlope.y));
        float flatLight = max(dot(flatNormal, uSandSun), .05);
        float sideLight = clamp(dot(detailNormal, uSandSun) / flatLight, 0., 1.06);
        float contact = 1. - .34 * dent;
        reflectedLight.directDiffuse *= sideLight * mix(1., lit, .90) * contact;
        reflectedLight.indirectDiffuse *= mix(1., sideLight * mix(1., lit, .54), .52) * contact;
        reflectedLight.directSpecular *= .14 * wet;
        reflectedLight.indirectSpecular *= wet;`)
      .replace('#include <opaque_fragment>', /* glsl */ `
        vec3 eye = normalize(cameraPosition - vSandWorld);
        vec3 rippleNormal = normalize(vec3(-slope.x * .4, 1., -slope.y * .4));
        vec3 refl = reflect(-eye, rippleNormal);
        float fresnel = .02 + .98 * pow(1. - max(dot(eye, rippleNormal), .02), 5.);
        float sheen = wet * (.04 + .22 * fresnel) + glass * (.03 + .16 * fresnel);
        vec3 reflSky = mix(vec3(0.86, 0.62, 0.50), vec3(0.48, 0.36, 0.38), smoothstep(.015, .62, refl.y));
        float align = max(dot(refl, uSandSun), 0.);
        reflSky += vec3(0.98, 0.78, 0.62) * pow(align, 14.) * .38;
        outgoingLight = mix(outgoingLight, reflSky, sheen);
        #include <opaque_fragment>`);
  };
  return mat;
}

// 生成真实外露红砖墙 + 自由张扬不协调的街头混搭涂鸦（修复 source-atop 填色 + 泡泡字/喷漆狂草/歪斜叠写/漆滴/涂鸦符号）
function createGraffitiWallMaterial(variant = 'main') {
  const W = 2048, H = 1024;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = W; colorCanvas.height = H;
  const ctx = colorCanvas.getContext('2d');

  // 离屏文字裁剪画布（使用 source-atop 保留亮彩渐变与拼贴小块，绘完立即释放临时像素缓冲）
  const letterCanvas = document.createElement('canvas');
  letterCanvas.width = W; letterCanvas.height = 460;
  const lctx = letterCanvas.getContext('2d');

  const next = seeded(variant === 'main' ? 4041 : variant === 'north' ? 8089 : 13579);

  // 1. 透明底画布：所有涂鸦直接喷绘并融合到原版 破损老屋.glb 自身真实墙面纹理上（不再盖假砖墙贴片）
  ctx.clearRect(0, 0, W, H);

  // 2. 街头随性喷漆底雾、飞溅漆点、手绘箭头/星星/涂鸦涂抹底色
  const mistCols = ['rgba(255,105,65,0.22)', 'rgba(90,210,245,0.20)', 'rgba(245,210,75,0.20)', 'rgba(240,105,170,0.20)', 'rgba(130,210,95,0.18)', 'rgba(155,115,245,0.20)'];
  for (let i = 0; i < 24; i++) {
    const sx = next() * W, sy = next() * H, sr = 70 + next() * 200;
    const g = ctx.createRadialGradient(sx, sy, 6, sx, sy, sr);
    g.addColorStop(0, mistCols[i % mistCols.length]);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
  }
  for (let i = 0; i < 360; i++) {
    ctx.fillStyle = mistCols[i % mistCols.length].replace(/0\.\d+\)/, '0.75)');
    ctx.beginPath();
    ctx.arc(next() * W, next() * H, 1.5 + next() * 5.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const PALETTES = [
    { base: '#b6a4f0', grad: '#e6deff', patches: ['#ff5c96', '#ffda55', '#42b8f0', '#5844b0'] },
    { base: '#6ecdf8', grad: '#d4f4ff', patches: ['#ec488a', '#78cc48', '#4c66d0', '#ffd048'] },
    { base: '#ff6ba8', grad: '#ffc4dc', patches: ['#78d84c', '#ffe04c', '#6c58d4', '#ff4444'] },
    { base: '#ffe066', grad: '#fff7c4', patches: ['#e04e8e', '#5ca4e8', '#ff7a3c', '#76c04c'] },
    { base: '#84cc4c', grad: '#cef298', patches: ['#ffd048', '#ec4e72', '#4ea8e8', '#3c7a28'] },
    { base: '#ff8040', grad: '#ffc898', patches: ['#5ec484', '#e8344c', '#ffe260', '#7c62d4'] },
    { base: '#806ce0', grad: '#beb2ff', patches: ['#ffac4c', '#5ce0e8', '#f04e8e', '#ffe468'] },
    { base: '#40c8e8', grad: '#b4f2ff', patches: ['#f25c98', '#ffd448', '#78cc48', '#3468b4'] },
    { base: '#ec4454', grad: '#ff9ca6', patches: ['#ffe050', '#60c8e8', '#7c56c0', '#88d054'] },
  ];

  const FONTS = {
    bubble: '"Wawati SC", "Yuanti SC", "PingFang SC", sans-serif',
    wild:   '"Xingkai SC", "STXingkai", "HanziPen SC", cursive',
    marker: '"HanziPen SC", "Wawati SC", "Marker Felt", cursive',
    latin:  '"Marker Felt", "Chalkduster", "Brush Script MT", cursive',
  };

  // A. 彩色拼贴泡泡字（支持任意位置、任意角度、任意大小，且自动限宽绝不超出墙面）
  const drawBubblePiece = (text, cx, cy, { size = 110, pal = 0, rot = 0, drips = 6, font = 'bubble' } = {}) => {
    const p = PALETTES[pal % PALETTES.length];
    const fontSpec = `900 ${size}px ${FONTS[font] || FONTS.bubble}`;
    ctx.font = fontSpec;
    const rawW = ctx.measureText(text).width;
    const maxAllowed = Math.min(cx - 28, W - 28 - cx) * 2;
    const scaleX = rawW > maxAllowed ? Math.max(0.45, maxAllowed / rawW) : 1.0;

    const bandH = letterCanvas.height;
    const bandCy = bandH * 0.5;
    lctx.clearRect(0, 0, W, bandH);
    lctx.save();
    lctx.translate(cx, bandCy);
    lctx.rotate(rot);
    lctx.scale(scaleX, 1.06);
    lctx.font = fontSpec;
    lctx.textAlign = 'center';
    lctx.textBaseline = 'middle';
    lctx.lineJoin = 'round';
    lctx.lineCap = 'round';
    lctx.lineWidth = Math.max(8, size * 0.12);
    lctx.strokeStyle = '#ffffff';
    lctx.fillStyle = '#ffffff';
    lctx.strokeText(text, 0, 0);
    lctx.fillText(text, 0, 0);

    // 关键：用 source-atop（而不是 source-in），保证渐变底色与全部拼贴色块都牢牢留在字形内部！
    lctx.globalCompositeOperation = 'source-atop';
    const rw = rawW + size;
    const grad = lctx.createLinearGradient(0, -size * 0.65, 0, size * 0.65);
    grad.addColorStop(0, p.grad);
    grad.addColorStop(0.55, p.base);
    grad.addColorStop(1, p.base);
    lctx.fillStyle = grad;
    lctx.fillRect(-rw * 0.6, -size, rw * 1.2, size * 2);

    const patchCount = Math.max(16, Math.round(text.length * 5));
    for (let k = 0; k < patchCount; k++) {
      lctx.fillStyle = p.patches[Math.floor(next() * p.patches.length)];
      lctx.globalAlpha = 0.78 + next() * 0.20;
      const px = (next() - 0.5) * rw * 0.92;
      const py = (next() - 0.5) * size * 0.92;
      lctx.fillRect(px, py, 10 + next() * (size * 0.16), 8 + next() * (size * 0.14));
    }
    lctx.globalAlpha = 0.34;
    lctx.fillStyle = '#ffffff';
    lctx.fillRect(-rw * 0.6, -size * 0.58, rw * 1.2, size * 0.18);
    lctx.restore();

    // 粗黑 3D 阴影 + 泡泡外轮廓
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(scaleX, 1.06);
    ctx.font = fontSpec;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(12, size * 0.25);
    ctx.strokeStyle = '#0e0c12';
    ctx.fillStyle = '#0e0c12';
    ctx.strokeText(text, 7, 9);
    ctx.fillText(text, 7, 9);
    ctx.lineWidth = Math.max(10, size * 0.21);
    ctx.strokeStyle = '#141218';
    ctx.strokeText(text, 0, 0);
    ctx.restore();

    ctx.drawImage(letterCanvas, 0, 0, W, bandH, 0, cy - bandCy, W, bandH);

    // 随性流漆滴落
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = p.base;
    for (let d = 0; d < drips; d++) {
      const dx = (next() - 0.5) * rawW * scaleX * 0.78;
      const dy = size * 0.24;
      const len = 18 + next() * (size * 0.55);
      const w = 2.5 + next() * 4.0;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.roundRect(dx, dy, w, len, w * 0.5);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(dx + w * 0.5, dy + len, w * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // B. 狂放手写/喷罐歪斜速写字（不规则、带过喷气雾与下划线/箭头涂鸦感）
  const drawWildTag = (text, cx, cy, { size = 72, color = '#ffe875', stroke = '#120e12', rot = 0, font = 'wild', underline = false, drips = 5 } = {}) => {
    const fontSpec = `700 ${size}px ${FONTS[font] || FONTS.wild}`;
    ctx.font = fontSpec;
    const rawW = ctx.measureText(text).width;
    const maxAllowed = Math.min(cx - 26, W - 26 - cx) * 2;
    const scaleX = rawW > maxAllowed ? Math.max(0.50, maxAllowed / rawW) : 1.0;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(scaleX, 1);
    ctx.font = fontSpec;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // 过喷霓虹雾
    ctx.filter = `blur(${Math.max(4, Math.round(size * 0.08))}px)`;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.42;
    ctx.fillText(text, 0, 0);
    ctx.filter = 'none';
    // 粗黑边
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = Math.max(6, size * 0.11);
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, 4, 5);
    ctx.strokeText(text, 0, 0);
    // 亮彩喷漆主体
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    // 随性涂鸦双下划线
    if (underline) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(4, size * 0.06);
      ctx.beginPath();
      ctx.moveTo(-rawW * 0.46, size * 0.56);
      ctx.quadraticCurveTo(0, size * 0.44, rawW * 0.48, size * 0.60);
      ctx.stroke();
    }
    // 滴漆
    for (let d = 0; d < drips; d++) {
      const dx = (next() - 0.5) * rawW * 0.75;
      const len = 14 + next() * (size * 0.62);
      const w = 2 + next() * 3.2;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.80;
      ctx.fillRect(dx, size * 0.25, w, len);
      ctx.beginPath();
      ctx.arc(dx + w * 0.5, size * 0.25 + len, w * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // C. 街头随手画的皇冠/星星/歪箭头小涂鸦
  const drawDoodle = (type, x, y, r, color, rot = 0) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (type === 'crown') {
      ctx.moveTo(-r, r * 0.4); ctx.lineTo(-r * 0.8, -r * 0.5); ctx.lineTo(-r * 0.2, r * 0.1);
      ctx.lineTo(0, -r * 0.7); ctx.lineTo(r * 0.2, r * 0.1); ctx.lineTo(r * 0.8, -r * 0.5);
      ctx.lineTo(r, r * 0.4); ctx.closePath();
    } else if (type === 'star') {
      for (let i = 0; i < 5; i++) {
        const a1 = (i * 2 * Math.PI) / 5 - Math.PI / 2;
        const a2 = a1 + Math.PI / 5;
        if (i === 0) ctx.moveTo(Math.cos(a1) * r, Math.sin(a1) * r);
        else ctx.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
        ctx.lineTo(Math.cos(a2) * r * 0.42, Math.sin(a2) * r * 0.42);
      }
      ctx.closePath();
    } else {
      ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(r * 0.4, -r * 0.45); ctx.lineTo(r, 0); ctx.lineTo(r * 0.4, r * 0.45);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (variant === 'main') {
    // 西主墙：项目台词和文学原文
    drawWildTag('路漫漫其修远兮 吾将上下而求索', W * 0.64, H * 0.18, { size: 58, color: '#8ad8ff', rot: 0.08, font: 'wild', drips: 6 });
    drawBubblePiece('雨天牌麻辣烫谁吃谁说棒！', W * 0.34, H * 0.12, { size: 92, pal: 5, rot: -0.075, drips: 9 });
    drawWildTag('老师我反钻了!!!', W * 0.84, H * 0.10, { size: 68, color: '#6dffb8', rot: 0.16, font: 'marker', underline: true, drips: 6 });
    drawBubblePiece('长风破浪会有时 直挂云帆济沧海', W * 0.42, H * 0.29, { size: 84, pal: 0, rot: 0.045, drips: 8 });
    drawDoodle('crown', W * 0.50, H * 0.36, 46, '#ffe058', -0.12);
    // 最大 C 位歪斜泡泡主字
    drawBubblePiece('直到我们再次相见', W * 0.51, H * 0.51, { size: 196, pal: 3, rot: -0.045, drips: 14 });
    drawWildTag('我们只是  好久不见', W * 0.21, H * 0.67, { size: 78, color: '#ff8cc2', rot: -0.14, font: 'wild', underline: true, drips: 7 });
    drawBubblePiece('海内存知己 天涯若比邻', W * 0.72, H * 0.68, { size: 76, pal: 2, rot: 0.065, drips: 7 });
    drawWildTag('地上本没有路 走的人多了 也便成了路', W * 0.48, H * 0.80, { size: 54, color: '#b4f470', rot: -0.025, font: 'marker', drips: 5 });
    drawBubblePiece('一蓑烟雨任平生', W * 0.25, H * 0.91, { size: 72, pal: 7, rot: 0.055, drips: 5 });
    drawBubblePiece('天下无双', W * 0.84, H * 0.30, { size: 112, pal: 8, rot: -0.11, drips: 10, font: 'wild' });
    drawDoodle('star', W * 0.11, H * 0.45, 36, '#ff6ca8', 0.3);
    drawDoodle('arrow', W * 0.89, H * 0.48, 52, '#6cf0ff', -0.25);
  } else if (variant === 'north') {
    // 北侧墙：古诗文涂鸦
    drawBubblePiece('人生如逆旅 我亦是行人', W * 0.36, H * 0.13, { size: 88, pal: 1, rot: -0.06, drips: 8 });
    drawWildTag('竹杖芒鞋轻胜马 谁怕！', W * 0.76, H * 0.17, { size: 64, color: '#ff705c', rot: 0.11, font: 'wild', underline: true, drips: 7 });
    drawWildTag('寄蜉蝣于天地 渺沧海之一粟', W * 0.26, H * 0.54, { size: 66, color: '#78f2e8', rot: -0.10, font: 'marker', drips: 6 });
    drawBubblePiece('天生我材必有用 千金散尽还复来', W * 0.42, H * 0.73, { size: 86, pal: 6, rot: -0.045, drips: 9 });
    drawWildTag('诗酒趁年华！', W * 0.85, H * 0.71, { size: 78, color: '#ff96c4', rot: 0.16, font: 'marker', underline: true, drips: 6 });
    drawDoodle('star', W * 0.89, H * 0.35, 38, '#ffe058', 0.2);
  } else {
    // 南侧墙：保留中文原文和项目标题
    drawWildTag('有一分热 发一分光！', W * 0.80, H * 0.14, { size: 70, color: '#ff5268', rot: -0.13, font: 'marker', underline: true, drips: 7 });
    drawWildTag('众里寻他千百度 蓦然回首 那人却在灯火阑珊处', W * 0.48, H * 0.51, { size: 60, color: '#68e8ff', rot: 0.04, font: 'wild', drips: 8 });
    drawBubblePiece('悟已往之不谏 知来者之可追', W * 0.30, H * 0.68, { size: 76, pal: 6, rot: -0.07, drips: 7 });
    drawWildTag('愿摆脱冷气 只是向上走', W * 0.76, H * 0.67, { size: 64, color: '#a8f268', rot: 0.08, font: 'marker', drips: 6 });
    drawWildTag('悄悄的我走了 正如我悄悄的来', W * 0.24, H * 0.86, { size: 50, color: '#ffb8d8', rot: 0.06, font: 'wild', drips: 5 });
    drawWildTag('DONEC RURSUS VIDEAMUS', W * 0.50, H * 0.95, { size: 46, color: '#f4e6cc', rot: -0.015, font: 'latin', drips: 3 });
    drawDoodle('crown', W * 0.12, H * 0.34, 40, '#ff884c', -0.2);
  }

  // 立即释放离屏临时画布缓冲，保留 colorCanvas 供 WebGL 上下文恢复时重传
  letterCanvas.width = 0;
  letterCanvas.height = 0;
  const map = new T.CanvasTexture(colorCanvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return { map };
}

// 辅助函数：精准镂空 破损老屋.glb 的单网格索引（挖出门洞与内部空间，保留原版真实破屋外观）
export function carveRuinModelGeometry(root, predicate) {
  root.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const geo = node.geometry.clone();
    node.geometry = geo;
    const pos = geo.attributes.position;
    if (!pos) return;
    if (geo.index) {
      const idx = geo.index.array;
      const kept = [];
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i], b = idx[i + 1], c = idx[i + 2];
        const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
        const my = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
        const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
        if (!predicate(mx, my, mz)) {
          kept.push(a, b, c);
        }
      }
      geo.setIndex(kept);
    }
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      node.material = mats.map((m) => {
        const cloned = m.clone();
        cloned.side = T.DoubleSide;
        return cloned;
      });
      if (!Array.isArray(mats) || mats.length === 1) node.material = node.material[0];
    }
    node.castShadow = true;
    node.receiveShadow = true;
  });
}

// 可进入的海边涂鸦老屋：直接把正字涂鸦连续喷绘在原版 破损老屋.glb 自身墙面上（内外全部正字不镜像、不断开、无空气墙）
function addWalkableGraffitiHouse(scene, circleColliders, wallColliders) {
  const group = new T.Group();
  group.name = '可进入的海边涂鸦老屋';
  const cx = HOUSE_CENTER.x;
  const cz = HOUSE_CENTER.z;
  const floorY = anGround(cx, cz);

  const mainTex = createGraffitiWallMaterial('main').map;
  const northTex = createGraffitiWallMaterial('north').map;
  const southTex = createGraffitiWallMaterial('south').map;
  // 登记到 extraTextures：纳入入场 GPU 预上传、webglcontextrestored 自动重传与离场释放
  group.userData.extraTextures = [mainTex, northTex, southTex];

  const load = loadOriginalModel({ original: '破损老屋.glb', label: '老屋' }, (gltf) => {
    const shell = gltf.scene;
    shell.name = '涂鸦屋原版破损老屋';
    // 仅在朝向海滩的正面 (+Z) 底层开出整洁门洞，绝不破坏屋顶和上层梁柱
    carveRuinModelGeometry(shell, (lx, ly, lz) => {
      return lz > 0.22 && Math.abs(lx) < 0.18 && ly < 0.29;
    });

    shell.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        m.customProgramCacheKey = () => 'an-ruin-direct-graffiti-v2';
        m.onBeforeCompile = (shader) => {
          shader.uniforms.uMainGraffiti = { value: mainTex };
          shader.uniforms.uNorthGraffiti = { value: northTex };
          shader.uniforms.uSouthGraffiti = { value: southTex };
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
              varying vec3 vRuinLocalPos;
              varying vec3 vRuinLocalNorm;`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
              vRuinLocalPos = position;
              vRuinLocalNorm = normalize(normal);`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
              uniform sampler2D uMainGraffiti;
              uniform sampler2D uNorthGraffiti;
              uniform sampler2D uSouthGraffiti;
              varying vec3 vRuinLocalPos;
              varying vec3 vRuinLocalNorm;`)
            .replace('#include <map_fragment>', `#include <map_fragment>
              // 按当前可见面的真实朝向（结合 gl_FrontFacing）连续三平面投影，保证里外所有墙面文字 100% 正向可读、绝不镜像、绝不断开
              vec3 nFace = normalize(gl_FrontFacing ? vRuinLocalNorm : -vRuinLocalNorm);
              float isWall = 1.0 - smoothstep(0.38, 0.65, abs(nFace.y));
              float inH = step(0.012, vRuinLocalPos.y) * step(vRuinLocalPos.y, 0.45);
              if (isWall > 0.05 && inH > 0.5) {
                float vCoord = clamp((vRuinLocalPos.y - 0.015) / 0.41, 0.0, 1.0);
                vec4 gCol = vec4(0.0);
                if (abs(nFace.z) >= abs(nFace.x)) {
                  // 前后墙面（西主墙）：按朝向自动保持从左到右正向
                  float uRaw = clamp((vRuinLocalPos.x + 0.46) / 0.92, 0.0, 1.0);
                  float u = nFace.z >= 0.0 ? uRaw : (1.0 - uRaw);
                  gCol = texture2D(uMainGraffiti, vec2(u, vCoord));
                } else {
                  // 左右两侧墙面（北墙万青 / 南墙草东）：按朝向自动保持正向且整面连续不断
                  float uRaw = clamp((vRuinLocalPos.z + 0.41) / 0.82, 0.0, 1.0);
                  float u = nFace.x < 0.0 ? uRaw : (1.0 - uRaw);
                  if (vRuinLocalPos.x < 0.0) gCol = texture2D(uSouthGraffiti, vec2(u, vCoord));
                  else gCol = texture2D(uNorthGraffiti, vec2(u, vCoord));
                }
                if (gCol.a > 0.02) {
                  float wallLuma = clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) * 1.45 + 0.30, 0.48, 1.15);
                  diffuseColor.rgb = mix(diffuseColor.rgb, gCol.rgb * wallLuma, gCol.a * isWall * 0.92);
                }
              }`);
        };
      }
    });

    shell.traverse((node) => { if (node.isMesh) node.frustumCulled = false; });
    shell.scale.setScalar(10.2);
    shell.rotation.y = Math.PI * 0.5;
    shell.position.set(cx, floorY - 0.16, cz);
    shell.updateMatrixWorld(true);
    group.add(shell);
    group.updateMatrixWorld(true);
  }, new GLTFLoader());

  // 按 破损老屋.glb 真实包围盒（worldX ∈ [-16.96, -8.04], worldZ ∈ [-6.99, +2.99]）补全三面实墙与东墙门洞两侧碰撞
  // 真门洞位于东墙 z ∈ [-3.84, -0.16]，保留 z ∈ [-3.55, -0.45]（宽 3.1m）完全畅通可进出
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      circleColliders.push({ x: cx + sx * 4.46, z: cz + sz * 4.99, r: 0.55 });
    }
  }
  wallColliders.push(
    { minX: -17.45, maxX: -16.45, minZ: -7.45, maxZ: 3.45 }, // 西实墙 (实墙 x=-16.96)
    { minX: -17.45, maxX: -7.55, minZ: -7.45, maxZ: -6.50 }, // 北实墙 (实墙 z=-6.99)
    { minX: -17.45, maxX: -7.55, minZ: 2.50, maxZ: 3.45 },   // 南实墙 (实墙 z=+2.99)
    { minX: -8.55, maxX: -7.55, minZ: -7.45, maxZ: -3.55 },  // 东墙北侧 (实墙 x=-8.04)
    { minX: -8.55, maxX: -7.55, minZ: -0.45, maxZ: 3.45 },   // 东墙南侧 (实墙 x=-8.04)
  );

  const interiorBounce = new T.PointLight('#ffe2c2', 2.4, 15.0, 1.4);
  interiorBounce.position.set(cx + 0.6, floorY + 2.7, cz);
  group.add(interiorBounce);

  scene.add(group);
  return load;
}

// 沙滩鹅卵石与碎贝壳
function addBeachPebbles(scene) {
  const next = seeded(90421);
  const dummy = new T.Object3D();
  const tint = new T.Color();
  const count = 420;
  const pebbles = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 1),
    new T.MeshStandardMaterial({ roughness: 0.56, metalness: 0.04 }),
    count
  );
  pebbles.name = '沙滩鹅卵石与小碎石';
  pebbles.receiveShadow = true;

  const palette = ['#2d2b2e', '#494543', '#685e56', '#8d8177', '#a89a8c', '#3c4043', '#7f6c5d'];
  for (let i = 0; i < count; i++) {
    const z = -22 + next() * 38;
    const sx = anShoreX(z);
    const x = sx - (0.35 + next() ** 1.25 * 9.5);
    if (Math.abs(x - HOUSE_CENTER.x) < HOUSE_W * 0.55 && Math.abs(z - HOUSE_CENTER.z) < HOUSE_D * 0.55) continue;
    const y = anGround(x, z);
    const s = 0.016 + next() ** 2.4 * 0.09;
    dummy.position.set(x, y - s * 0.18, z);
    dummy.rotation.set(next() * 0.4, next() * Math.PI * 2, next() * 0.4);
    dummy.scale.set(s * (0.8 + next() * 0.65), s * (0.38 + next() * 0.28), s * (0.7 + next() * 0.55));
    dummy.updateMatrix();
    pebbles.setMatrixAt(i, dummy.matrix);
    tint.set(palette[Math.floor(next() * palette.length)]);
    pebbles.setColorAt(i, tint);
  }
  pebbles.instanceMatrix.needsUpdate = true;
  if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  scene.add(pebbles);
}

// 远景海湾雾中的高脚瞭望亭木桩基座（已移除原来海上那两个发假的程序化渔网/船架）
function addDistantBayStructures(scene) {
  const group = new T.Group();
  group.name = '远景海湾木桩基座';
  const darkWood = new T.MeshStandardMaterial({ color: '#4b3b38', roughness: 0.92 });

  const px = -2.6, pz = -40.0;
  for (const dx of [-1.8, 0, 1.8]) {
    for (const dz of [-1.8, 1.8]) {
      const pile = new T.Mesh(new T.CylinderGeometry(0.11, 0.14, 4.6, 6), darkWood);
      pile.position.set(px + dx, 1.6, pz + dz);
      group.add(pile);
    }
  }
  const deck = new T.Mesh(new T.BoxGeometry(4.6, 0.24, 4.4), darkWood);
  deck.position.set(px, 3.8, pz);
  group.add(deck);
  scene.add(group);
}

// 生成写实土豆资产：32×24 高精度真实 3D 芽眼凹坑块茎模型（多形态）+ 512×512 真实土豆皮漫反射/法线/粗糙度 PBR 贴图
let cachedPotatoAssets = null;
export function createHighResPotatoAssets() {
  if (cachedPotatoAssets) return cachedPotatoAssets;

  const buildPotatoGeo = (seedNum, aspectX, aspectY, aspectZ, bendAmp) => {
    const next = seeded(seedNum);
    const geo = new T.SphereGeometry(0.145, 32, 24);
    const pos = geo.attributes.position;

    // 在块茎表面随机分布 8 个真实的 3D 物理凹陷芽眼
    const eyes = Array.from({ length: 8 }, () => {
      const th = next() * Math.PI * 2;
      const ph = Math.acos(2 * next() - 1);
      return {
        dir: new T.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)),
        r: 0.24 + next() * 0.14,
        depth: 0.011 + next() * 0.007,
      };
    });

    const v = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      v.set(x, y, z).normalize();

      // 柔和的真实土豆不对称块茎轮廓（微微肾形弯曲 + 一头略粗一头略收）
      const ny = y / 0.145;
      const taper = 1.0 - 0.10 * ny + 0.04 * Math.sin(ny * 2.5);
      const bendX = bendAmp * Math.sin(ny * 2.2);
      const bendZ = bendAmp * 0.55 * Math.cos(ny * 1.9);
      const organic = 1.0
        + 0.048 * Math.sin(v.x * 4.2 + v.y * 3.1 + seedNum)
        + 0.032 * Math.cos(v.z * 5.0 - v.y * 3.6 + seedNum * 0.7)
        + 0.018 * Math.sin((v.x - v.z) * 6.5);

      // 真实 3D 芽眼凹坑（靠近芽眼中心平滑向内凹陷）
      let indent = 0;
      for (const eye of eyes) {
        const ang = Math.acos(T.MathUtils.clamp(v.dot(eye.dir), -1, 1));
        if (ang < eye.r) {
          const t = 1 - ang / eye.r;
          indent += eye.depth * t * t * (3 - 2 * t);
        }
      }

      const rScale = Math.max(0.72, organic - indent * 5.5);
      pos.setXYZ(
        i,
        (x * aspectX * taper + bendX) * rScale,
        y * aspectY * rScale,
        (z * aspectZ * taper + bendZ) * rScale
      );
    }
    geo.computeVertexNormals();
    return geo;
  };

  // 3 种不同自然形态的土豆（长圆黄心、微弯肾形、饱满厚实），告别千篇一律的假球感
  const geometries = [
    buildPotatoGeo(55101, 0.88, 1.32, 0.78, 0.016),
    buildPotatoGeo(55207, 0.94, 1.20, 0.84, -0.012),
    buildPotatoGeo(55313, 0.82, 1.38, 0.76, 0.020),
  ];

  // 512×512 真实写实土豆皮：漫反射 + 高度图转切线空间法线贴图 + 粗糙度贴图
  const S = 512;
  const col = document.createElement('canvas');
  col.width = S; col.height = S;
  const ctx = col.getContext('2d');

  const hCanvas = document.createElement('canvas');
  hCanvas.width = S; hCanvas.height = S;
  const hctx = hCanvas.getContext('2d');

  const rCanvas = document.createElement('canvas');
  rCanvas.width = S; rCanvas.height = S;
  const rctx = rCanvas.getContext('2d');

  const next = seeded(55109);
  // 真实黄皮土豆自然底色（微带土褐与奶油暖黄过渡）
  const baseGrad = ctx.createLinearGradient(0, 0, 0, S);
  baseGrad.addColorStop(0, '#cfa66c');
  baseGrad.addColorStop(0.5, '#c29457');
  baseGrad.addColorStop(1, '#b18046');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#c8c8c8'; // ~0.78 哑光土豆皮质感
  rctx.fillRect(0, 0, S, S);

  // 大面积细腻泥土色斑与天然表皮冷暖过渡
  for (let i = 0; i < 460; i++) {
    const x = next() * S, y = next() * S, r = 16 + next() * 54;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const kind = next();
    if (kind < 0.45) g.addColorStop(0, 'rgba(132,92,46,0.16)');
    else if (kind < 0.82) g.addColorStop(0, 'rgba(232,202,148,0.15)');
    else g.addColorStop(0, 'rgba(92,66,38,0.14)'); // 沾染的微弱干泥印
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();

    const hg = hctx.createRadialGradient(x, y, 2, x, y, r * 0.7);
    hg.addColorStop(0, kind < 0.5 ? 'rgba(155,155,155,0.12)' : 'rgba(105,105,105,0.12)');
    hg.addColorStop(1, 'rgba(128,128,128,0)');
    hctx.fillStyle = hg;
    hctx.beginPath(); hctx.arc(x, y, r * 0.7, 0, Math.PI * 2); hctx.fill();
  }

  // 真实土豆皮细密纸质纹与浅色木栓皮孔微点（lenticels）
  for (let i = 0; i < 1800; i++) {
    const x = next() * S, y = next() * S;
    const isLight = next() < 0.52;
    ctx.fillStyle = isLight ? 'rgba(244,224,184,0.28)' : 'rgba(96,66,34,0.24)';
    ctx.beginPath();
    ctx.ellipse(x, y, 0.8 + next() * 1.6, 0.5 + next() * 1.0, next() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    hctx.fillStyle = isLight ? 'rgba(165,165,165,0.22)' : 'rgba(95,95,95,0.22)';
    hctx.fillRect(x, y, 1.5, 1.5);
  }

  // 柔和写实芽眼与暗褐窝影
  for (let i = 0; i < 14; i++) {
    const ex = 36 + next() * (S - 72);
    const ey = 36 + next() * (S - 72);
    const er = 6 + next() * 6.5;
    const rot = (next() - 0.5) * 0.7;
    const eg = ctx.createRadialGradient(ex, ey, 1, ex, ey, er * 1.5);
    eg.addColorStop(0, 'rgba(72,44,20,0.62)');
    eg.addColorStop(0.5, 'rgba(116,76,38,0.30)');
    eg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = eg;
    ctx.beginPath(); ctx.ellipse(ex, ey, er * 1.5, er * 0.88, rot, 0, Math.PI * 2); ctx.fill();

    const hg = hctx.createRadialGradient(ex, ey, 1, ex, ey, er * 1.4);
    hg.addColorStop(0, '#363636');
    hg.addColorStop(1, 'rgba(128,128,128,0)');
    hctx.fillStyle = hg;
    hctx.beginPath(); hctx.arc(ex, ey, er * 1.4, 0, Math.PI * 2); hctx.fill();

    rctx.fillStyle = 'rgba(240,240,240,0.65)';
    rctx.beginPath(); rctx.arc(ex, ey, er * 1.2, 0, Math.PI * 2); rctx.fill();
  }

  // 从高度图烘焙真实切线空间法线贴图（让夕阳光照出细腻表皮质感）
  const hData = hctx.getImageData(0, 0, S, S).data;
  const nData = new Uint8Array(S * S * 4);
  const hAt = (x, y) => hData[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * 2.2;
      const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * 2.2;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const off = (y * S + x) * 4;
      nData[off]     = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nData[off + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nData[off + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nData[off + 3] = 255;
    }
  }
  const normalMap = new T.DataTexture(nData, S, S);
  normalMap.wrapS = normalMap.wrapT = T.RepeatWrapping;
  normalMap.needsUpdate = true;

  const map = new T.CanvasTexture(col);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  const roughnessMap = new T.CanvasTexture(rCanvas);

  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new T.Vector2(0.55, 0.55),
    roughnessMap,
    roughness: 0.86,
    metalness: 0.01,
  });

  cachedPotatoAssets = { geometry: geometries[0], geometries, material };
  return cachedPotatoAssets;
}

// 涂鸦屋旁边的真实土豆树：直接复用高清 3D 树模（红枫树.glb 调色为自然海边翠绿枝叶）+ 满树垂挂 48 颗写实 3D 土豆
function addPotatoTree(scene, circleColliders) {
  const next = seeded(88421);
  const group = new T.Group();
  group.name = '土豆树';
  const tx = POTATO_TREE_POS.x;
  const tz = POTATO_TREE_POS.z;
  const ty = anGround(tx, tz);
  group.position.set(tx, ty - 0.14, tz);

  const { geometries: potatoGeos, material: basePotatoMat } = createHighResPotatoAssets();
  const potatoTints = ['#e6cfa8', '#d8b786', '#cca26c', '#efdab4', '#bf915c'];
  const potatoMats = potatoTints.map((hex) => {
    const m = basePotatoMat.clone();
    m.color = new T.Color(hex);
    return m;
  });
  const stemMat = new T.MeshStandardMaterial({ color: '#463726', roughness: 0.92 });
  const stemGeo = new T.CylinderGeometry(0.007, 0.010, 0.22, 6);

  const hangingGroup = new T.Group();
  const hangingItems = [];
  group.add(hangingGroup);

  const spawnHangingPotatoes = (anchors) => {
    const total = Math.min(48, anchors.length);
    for (let i = 0; i < total; i++) {
      const a = anchors[i];
      const hanger = new T.Group();
      hanger.position.set(a.x, a.y, a.z);

      const stem = new T.Mesh(stemGeo, stemMat);
      stem.position.y = -0.10;
      hanger.add(stem);

      const geo = potatoGeos[i % potatoGeos.length];
      const mat = potatoMats[i % potatoMats.length];
      const pod = new T.Mesh(geo, mat);
      const sc = 0.78 + next() * 0.48;
      pod.scale.set(sc * (0.92 + next() * 0.18), sc, sc * (0.90 + next() * 0.20));
      pod.position.y = -0.23 - sc * 0.08;
      pod.rotation.set((next() - 0.5) * 0.38, next() * Math.PI * 2, (next() - 0.5) * 0.38);
      pod.castShadow = true;
      pod.receiveShadow = true;
      hanger.add(pod);

      hangingGroup.add(hanger);
      hangingItems.push({ node: hanger, phase: next() * Math.PI * 2, speed: 1.05 + next() * 0.65 });
    }
  };

  const TREE_SCALE = 6.2;

  const load = loadOriginalModel(originalModels.potatoTree, (gltf) => {
    const tree = gltf.scene;
    tree.name = '土豆树真实3D树体';
    const canopyCandidates = [];

    tree.traverse((node) => {
      if (!node.isMesh) return;
      node.frustumCulled = false;
      node.castShadow = true;
      node.receiveShadow = true;

      if (node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        const converted = mats.map((orig) => {
          const m = orig.clone();
          m.roughness = Math.max(m.roughness ?? 0.8, 0.76);
          m.customProgramCacheKey = () => 'potato-tree-green-canopy-v1';
          m.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              // 仅将红枫叶暖红/橙红色相平滑转为自然浓郁的植物橄榄绿，树干棕褐纹理完全保留原色
              float redness = diffuseColor.r - max(diffuseColor.g, diffuseColor.b);
              float leafMask = smoothstep(0.035, 0.18, redness);
              float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
              vec3 lushLeaf = vec3(luma * 0.58, luma * 0.86, luma * 0.34);
              diffuseColor.rgb = mix(diffuseColor.rgb, lushLeaf, leafMask * 0.94);`
            );
          };
          return m;
        });
        node.material = Array.isArray(node.material) ? converted : converted[0];
      }

      // 从真实树冠中下层采样挂土豆的枝梢锚点
      const pos = node.geometry?.attributes?.position;
      if (pos) {
        const stride = Math.max(1, Math.floor(pos.count / 900));
        for (let i = 0; i < pos.count; i += stride) {
          const lx = pos.getX(i), ly = pos.getY(i), lz = pos.getZ(i);
          const rHoriz = Math.hypot(lx, lz);
          // 挂点高度全部在 2.35m 以上，绝不碰狐狸头部穿模
          if (ly > 0.38 && ly < 0.72 && rHoriz > 0.11 && rHoriz < 0.42) {
            canopyCandidates.push(new T.Vector3(lx * TREE_SCALE, ly * TREE_SCALE, lz * TREE_SCALE));
          }
        }
      }
    });

    tree.scale.setScalar(TREE_SCALE);
    tree.updateMatrixWorld(true);
    group.add(tree);

    const picked = [];
    for (let i = canopyCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = canopyCandidates[i];
      canopyCandidates[i] = canopyCandidates[j];
      canopyCandidates[j] = tmp;
    }
    for (const pt of canopyCandidates) {
      if (picked.length >= 48) break;
      if (picked.every((q) => q.distanceToSquared(pt) > 0.24)) {
        picked.push(pt);
      }
    }
    spawnHangingPotatoes(picked);
    group.updateMatrixWorld(true);
  });

  // 树根周围沙滩上自然散落 6 颗熟透掉落的写实土豆（逐个加防穿模碰撞体，狐狸不会踩穿土豆）
  for (let f = 0; f < 6; f++) {
    const ang = (f / 6) * Math.PI * 2 + 0.4;
    const dist = 1.45 + next() * 0.75;
    const fx = Math.cos(ang) * dist;
    const fz = Math.sin(ang) * dist;
    const pod = new T.Mesh(potatoGeos[f % potatoGeos.length], potatoMats[f % potatoMats.length]);
    const sc = 0.85 + next() * 0.35;
    pod.scale.set(sc, sc * 0.95, sc * 0.88);
    pod.position.set(fx, anGround(tx + fx, tz + fz) - ty + 0.15, fz);
    pod.rotation.set(Math.PI * 0.44 + (next() - 0.5) * 0.3, next() * Math.PI * 2, (next() - 0.5) * 0.4);
    pod.castShadow = true;
    pod.receiveShadow = true;
    group.add(pod);
    circleColliders.push({ x: tx + fx, z: tz + fz, r: 0.32 });
  }

  scene.add(group);
  circleColliders.push({ x: tx, z: tz, r: 1.25 });

  return {
    group, load,
    update(t) {
      for (const h of hangingItems) {
        h.node.rotation.z = Math.sin(t * h.speed + h.phase) * 0.048;
        h.node.rotation.x = Math.cos(t * h.speed * 0.8 + h.phase) * 0.032;
      }
    },
  };
}

// 在视野开阔的海滩上插成一排随风飘扬的 12 面性少数群体旗帜（含小六色彩虹旗及各群体代表旗帜）
function addPrideFlagsRow(scene, clock, circleColliders) {
  const group = new T.Group();
  group.name = '沙滩性少数群体旗帜排';

  const FLAGS = [
    { name: '六色彩虹旗', stripes: ['#E40303', '#FF8C00', '#FFED00', '#008026', '#24408E', '#732982'] },
    { name: '女同性恋旗', stripes: ['#D52D00', '#FF9A56', '#FFFFFF', '#D362A4', '#A30262'] },
    { name: '男同性恋旗', stripes: ['#078D70', '#98E8C1', '#FFFFFF', '#7BADE2', '#3D1A78'] },
    { name: '双性恋旗',   stripes: ['#D60270', '#D60270', '#9B4F96', '#0038A8', '#0038A8'] },
    { name: '跨性别旗',   stripes: ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'] },
    { name: '非二元性别旗', stripes: ['#FCF434', '#FFFFFF', '#9C59D1', '#2C2C2C'] },
    { name: '泛性恋旗',   stripes: ['#FF218C', '#FFD800', '#21B1FF'] },
    { name: '无性恋旗',   stripes: ['#111111', '#A3A3A3', '#FFFFFF', '#800080'] },
    { name: '无浪漫倾向旗', stripes: ['#3DA542', '#A7D379', '#FFFFFF', '#A9A9A9', '#111111'] },
    { name: '酷儿性别旗', stripes: ['#B57EDC', '#FFFFFF', '#4A8123'] },
    { name: '流动性别旗', stripes: ['#FF76A4', '#FFFFFF', '#C011D7', '#111111', '#2F3CBE'] },
    { name: '间性旗',     intersex: true },
  ];

  const makeFlagTexture = (spec) => {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 160;
    const ctx = c.getContext('2d');
    if (spec.intersex) {
      ctx.fillStyle = '#FFD800';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = '#7902AA';
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.arc(c.width * 0.5, c.height * 0.5, 42, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const sh = c.height / spec.stripes.length;
      spec.stripes.forEach((hex, idx) => {
        ctx.fillStyle = hex;
        ctx.fillRect(0, idx * sh, c.width, sh + 1);
      });
    }
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 0; y < c.height; y += 3) ctx.fillRect(0, y, c.width, 1);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };

  const poleMat = new T.MeshStandardMaterial({ color: '#5c4b3c', roughness: 0.75, metalness: 0.15 });
  const capMat = new T.MeshStandardMaterial({ color: '#d8b778', roughness: 0.35, metalness: 0.72 });
  const poleGeo = new T.CylinderGeometry(0.018, 0.024, 1.85, 8);
  const capGeo = new T.SphereGeometry(0.032, 10, 8);

  const clothW = 0.74, clothH = 0.46;
  const clothGeo = new T.PlaneGeometry(clothW, clothH, 20, 10);
  clothGeo.translate(clothW * 0.5, 0, 0);

  FLAGS.forEach((spec, i) => {
    const z = 6.6 - i * 1.10;
    const x = anShoreX(z) - 2.35;
    const y = anGround(x, z);

    const holder = new T.Group();
    holder.name = spec.name;
    holder.position.set(x, y, z);
    holder.rotation.y = Math.PI * 0.78;

    const pole = new T.Mesh(poleGeo, poleMat);
    pole.position.y = 0.85;
    pole.castShadow = true;
    holder.add(pole);

    const cap = new T.Mesh(capGeo, capMat);
    cap.position.y = 1.79;
    holder.add(cap);

    const flagMat = new T.MeshStandardMaterial({
      map: makeFlagTexture(spec),
      roughness: 0.72,
      metalness: 0.02,
      side: T.DoubleSide,
    });
    const phase = i * 0.65;
    flagMat.customProgramCacheKey = () => 'an-pride-flag-wind-v1';
    flagMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = clock;
      shader.uniforms.uFlagPhase = { value: phase };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uWindTime;
          uniform float uFlagPhase;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float pin = clamp(position.x / ${clothW.toFixed(2)}, 0.0, 1.0);
          float wave = sin(position.x * 8.5 - uWindTime * 4.4 + uFlagPhase) * 0.068
            + sin(position.x * 16.0 - uWindTime * 6.8 + position.y * 4.0 + uFlagPhase) * 0.022;
          transformed.z += wave * pin * (0.45 + 0.55 * pin);
          transformed.y += sin(uWindTime * 2.6 + uFlagPhase) * 0.018 * pin;`);
    };

    const cloth = new T.Mesh(clothGeo, flagMat);
    cloth.position.set(0.015, 1.50, 0);
    cloth.castShadow = true;
    holder.add(cloth);

    group.add(holder);
    circleColliders.push({ x, z, r: 0.16 });
  });

  scene.add(group);
}

export function createAnTerrain(scene, { noise, clock, sun }) {
  const cols = 156, rows = 156;
  const side = cols + 1;
  const positions = [], shoreAttr = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    const vz = j / rows;
    const z = -70 + vz * 106;
    for (let i = 0; i <= cols; i++) {
      const ux = i / cols;
      const x = -34 + ux * 64;
      positions.push(x, anGround(x, z), z);
      shoreAttr.push(anShoreDistance(x, z));
      if (i < cols && j < rows) {
        const a = j * side + i, b = a + side;
        if ((i + j) % 2 === 0) indices.push(a, b, a + 1, a + 1, b, b + 1);
        else indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('shoreDistance', new T.Float32BufferAttribute(shoreAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const pawprints = createCrimsonPawprints(clock);
  const terrain = new T.Mesh(geo, createAnSandMaterial(noise, clock, sun, pawprints));
  terrain.name = '《岸》写实灰褐湿沙滩';
  terrain.receiveShadow = true;
  terrain.userData.addPawPrint = pawprints.addPawPrint;
  scene.add(terrain);

  const circleColliders = [];
  const wallColliders = [];

  const loads = [];
  addBeachPebbles(scene);
  loads.push({ label: '老屋', load: addWalkableGraffitiHouse(scene, circleColliders, wallColliders) });
  addDistantBayStructures(scene);
  addPrideFlagsRow(scene, clock, circleColliders);
  const potatoTree = addPotatoTree(scene, circleColliders);
  loads.push({ label: '土豆树', load: potatoTree.load });

  const placeModel = (file, label, placements) => {
    const fileName = file.replace(/^models\//, '');
    const load = loadOriginalModel({ original: fileName, label }, (gltf) => {
      const tpl = gltf.scene;
      tpl.updateMatrixWorld(true);
      const rawBox = new T.Box3().setFromObject(tpl);
      const rawCenter = rawBox.getCenter(new T.Vector3());

      for (const p of placements) {
        const inst = tpl.clone(true);
        inst.traverse((n) => {
          if (!n.isMesh) return;
          n.frustumCulled = false;
          n.castShadow = p.shadow !== false;
          n.receiveShadow = true;
          if (p.darkTint && n.material) {
            n.material = n.material.clone();
            if (n.material.color) n.material.color.multiplyScalar(p.darkTint);
            if (p.roughness != null) n.material.roughness = p.roughness;
          }
        });
        const sx = p.scaleX ?? p.scale;
        const sy = p.scaleY ?? p.scale;
        const sz = p.scaleZ ?? p.scale;
        inst.scale.set(sx, sy, sz);
        inst.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
        const y = (p.y != null ? p.y : anGround(p.x, p.z)) - rawBox.min.y * sy + (p.sink ?? 0);
        inst.position.set(p.x - rawCenter.x * sx * 0.15, y, p.z - rawCenter.z * sz * 0.15);
        inst.updateMatrixWorld(true);
        scene.add(inst);
        if (p.radius) circleColliders.push({ x: p.x, z: p.z, r: p.radius });
      }
    }, new GLTFLoader());
    loads.push({ label, load });
  };

  // 苔藓大礁石（错开出生点、涂鸦屋门口、土豆树与靠海破旧老屋/王座升起空地）
  placeModel('models/rock_moss_set_02.glb', '礁石', [
    { x: -7.8, z: 8.5,  scale: 1.35, scaleY: 2.2, ry: 0.4, sink: -0.22, darkTint: 0.58, roughness: 0.48, radius: 2.35 },
    { x: -9.8, z: 4.5,  scale: 1.55, scaleY: 2.6, ry: 1.2, sink: -0.28, darkTint: 0.55, roughness: 0.50, radius: 2.65 },
    // 中景伸入浪花里的标志性暗礁群
    { x: 1.8,  z: -8.5, scale: 1.30, scaleY: 2.0, ry: 2.1, sink: -0.20, darkTint: 0.54, roughness: 0.40, radius: 2.25 },
    { x: 3.4,  z: -9.8, scale: 0.90, scaleY: 1.3, ry: 0.8, sink: -0.22, darkTint: 0.52, roughness: 0.38, radius: 1.65 },
    { x: -11.0, z: -21.5, scale: 1.65, scaleY: 2.3, ry: 1.5, sink: -0.32, darkTint: 0.58, roughness: 0.52, radius: 2.75 },
  ]);

  // 石拱门立在院落北侧通往靠海破旧老屋的路径旁（原不可进的实心破损老屋已改为 an-ruin-throne.js 可进入破旧老屋）
  placeModel('models/chinese moon gate 3d model.glb', '石拱门', [
    { x: HOUSE_CENTER.x + HOUSE_W * 0.5 + 3.2, z: HOUSE_CENTER.z - 5.2, scale: 4.8, ry: Math.PI * 0.42, sink: -0.16, darkTint: 0.76 },
  ]);

  // 远景海湾雾气中的海边高脚瞭望亭 + 海上两艘用户自己的木船模型 + 浅滩搁浅木船
  placeModel('models/chinese pavilion 3d model.glb', '瞭望亭', [
    { x: -2.6, z: -40.0, y: 3.85, scale: 5.2, ry: 0.3, shadow: false, darkTint: 0.62 },
  ]);
  placeModel('models/木船.glb', '木船', [
    { x: 11.5, z: -18.5, y: -0.06, scale: 5.4, ry: 0.48, rx: 0.03, rz: 0.04, darkTint: 0.72 },
    { x: 17.5, z: -31.5, y: -0.06, scale: 6.0, ry: -0.58, rx: -0.02, rz: -0.04, darkTint: 0.66 },
    { x: 1.8,  z: -20.5, scale: 4.6, ry: 0.65, rz: 0.14, sink: -0.12, darkTint: 0.70, radius: 1.8 },
  ]);

  function constrain(position) {
    position.x = T.MathUtils.clamp(position.x, -22, anShoreX(position.z) + 0.65);
    position.z = T.MathUtils.clamp(position.z, -26, 22);

    // 1. 圆形礁石与木船防穿模
    for (const c of circleColliders) {
      const dx = position.x - c.x;
      const dz = position.z - c.z;
      const d = Math.hypot(dx, dz);
      if (d < c.r && d > 1e-4) {
        position.x = c.x + (dx / d) * c.r;
        position.z = c.z + (dz / d) * c.r;
      }
    }

    // 2. 老屋四面墙体精准 AABB 防穿模（大门洞完全畅通，可自由进出屋子看涂鸦）
    for (const b of wallColliders) {
      if (position.x > b.minX && position.x < b.maxX && position.z > b.minZ && position.z < b.maxZ) {
        const dL = position.x - b.minX;
        const dR = b.maxX - position.x;
        const dN = position.z - b.minZ;
        const dS = b.maxZ - position.z;
        const m = Math.min(dL, dR, dN, dS);
        if (m === dL) position.x = b.minX;
        else if (m === dR) position.x = b.maxX;
        else if (m === dN) position.z = b.minZ;
        else position.z = b.maxZ;
      }
    }
  }

  return {
    terrain,
    ground: anGround,
    constrain,
    potatoTree,
    loads,
    cancel() {
      for (const { load } of loads) load.cancel?.();
    },
  };
}
