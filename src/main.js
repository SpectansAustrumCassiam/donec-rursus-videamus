import { PCFSoftShadowMap, PerspectiveCamera, Vector2, WebGLRenderer } from 'three';
import { ActManager } from './act-manager.js';
import { Explorer } from './explorer.js';
import { Hud } from './hud.js';
import { Post } from './render/post.js';
import { createResolutionBudget } from './render/resolution.js';
import { makeNoise } from './art/coast-atmosphere.js';
import { createIsland } from './acts/island.js';
import { createBeach } from './acts/beach.js';
import { createGarden } from './acts/garden.js';
import { createSnow } from './acts/snow.js';
import { createKongshui } from './acts/kongshui.js';
import { createAn } from './acts/an.js';
import { createStormIsland } from './acts/storm-island.js';
import { createEnding } from './acts/ending.js';
import { createCupJourney } from './cup-journey.js';
import { createAmbience } from './art/ambience.js';
import './style.css';
import { boundMobileShadows, createLandscape } from './landscape.js';
import { clearGameAssetCache, ASSET_CACHE_NAME } from './asset-cache.js';
import { runDownloadGate } from './download-gate.js';
import { collectSceneTextures } from './art/source-gltf.js';
import { getPerfReport, recordTiming } from './perf-timing.js';

const world = document.querySelector('#world');
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
const canvas = renderer.domElement;
canvas.tabIndex = -1;
world.append(canvas);
const camera = new PerspectiveCamera(55, 1, 0.04, 3000);
camera.layers.enable(1);
const noise = makeNoise();
const handheld = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse), (any-pointer: coarse)').matches;
const post = new Post(renderer, noise, { handheld });
const hud = new Hud();
const audio = createAmbience();
const player = new Explorer(camera, canvas, hud.stick);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const parameters = new URLSearchParams(location.search);
const requestedAct = parameters.get('act');
// 可选实验参数 ?fastStart=1：仅首幕核心资源下完即进场并后台续下其余幕（默认关闭，正式版仍保持完整预下载）
const fastStart = parameters.get('fastStart') === '1';
let backgroundPreload = { active: false, done: false, cachedCount: 0, totalCount: 0 };
const cupJourney = createCupJourney({ persistent: !requestedAct });
const drawingSize = new Vector2();
const resolution = createResolutionBudget({
  handheld,
  apply(width, height, ratio) {
    renderer.setDrawingBufferSize(width, height, ratio);
    renderer.getDrawingBufferSize(drawingSize);
    post.setSize(drawingSize.x, drawingSize.y);
  },
});
const manager = new ActManager({
  island: createIsland,
  beach: createBeach,
  beach_jiangan: (ctx) => createBeach({ ...ctx, fromKongshui: true }),
  garden: (ctx) => createGarden({ ...ctx, handheld }),
  snow: createSnow,
  kongshui: (ctx) => createKongshui({ ...ctx, handheld }),
  an: createAn,
  an_egg: (ctx) => createAn({ ...ctx, forceEgg: true }),
  storm_island: createStormIsland,
  ending: createEnding,
},
  { player, hud, renderer, noise, reducedMotion, cupJourney,
    goTo: (id) => manager.goTo(id) });

// 截图用机位：x,y,z,目标x,目标y,目标z。四个数仍沿用角色位置与朝向。
const shot = parameters.get('shot')?.split(',').map(Number);
const shotCamera = shot?.length === 6 && shot.every(Number.isFinite) ? camera.clone() : null;
if (shotCamera) {
  const [x, y, z, targetX, targetY, targetZ] = shot;
  shotCamera.position.set(x, y, z);
  shotCamera.lookAt(targetX, targetY, targetZ);
  shotCamera.updateMatrixWorld();
}

function resize() {
  const width = world.clientWidth, height = world.clientHeight;
  camera.aspect = width / height;
  camera.fov = 55 + Math.max(0, Math.min(0.65, 1 - camera.aspect)) * 18;
  camera.updateProjectionMatrix();
  if (shotCamera) {
    shotCamera.aspect = camera.aspect;
    shotCamera.fov = camera.fov;
    shotCamera.updateProjectionMatrix();
  }
  resolution.resize(width, height, devicePixelRatio);
}
const landscape = createLandscape({ player, resize });
if (!landscape.mobile) {
  window.addEventListener('resize', resize);
  resize();
}

let eHeld = false;
const interact = () => { if (!landscape.blocked) manager.interact(); };
hud.prompt.button.addEventListener('click', interact);
hud.dialogueNext.addEventListener('click', interact);
canvas.addEventListener('click', (event) => {
  canvas.focus({ preventScroll: true });
  if (event.pointerType === 'touch' || player.locked || matchMedia('(pointer: coarse)').matches) return;
  try { canvas.requestPointerLock()?.catch(() => {}); } catch {}
});
document.addEventListener('keydown', event => {
  if (event.code !== 'KeyE' || event.repeat || eHeld || event.altKey || event.ctrlKey || event.metaKey) return;
  eHeld = true;
  interact();
});
document.addEventListener('keyup', event => {
  if (event.code === 'KeyE') eHeld = false;
});
window.addEventListener('blur', () => { eHeld = false; });

let contextLost = false;
let contextLostCount = 0;
let contextRestoredCount = 0;

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  contextLost = true;
  contextLostCount++;
  previous = undefined;
  console.warn('[webgl] context lost');
  hud.setSceneLoading('加载中…', null);
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  contextRestoredCount++;
  previous = undefined;
  resize();
  noise.needsUpdate = true;
  const currentScene = manager.current?.scene;
  if (currentScene) {
    const textures = collectSceneTextures(currentScene);
    for (const tex of textures) {
      tex.needsUpdate = true;
      try { renderer.initTexture(tex); } catch {}
    }
    try { renderer.initTexture(noise); } catch {}
    try { renderer.compile(currentScene, shotCamera ?? camera); } catch {}
  }
  hud.setSceneLoading(null);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) audio.stop();
  else {
    previous = undefined;
    resolution.reset();
  }
});

const start = Object.hasOwn(manager.factories, requestedAct) ? requestedAct : cupJourney.resumeAct ?? 'island';
const ACT_PRIORITY_ASSETS = {
  island: [
    'models/fox.glb', 'models/狐狸.glb', 'models/rock_moss_set_02.glb',
    'textures/island-reliefs/alert-height.png', 'textures/island-reliefs/curled-height.png',
    'textures/island-reliefs/seated-height.png', 'textures/island-reliefs/walking-height.png',
  ],
  beach: ['models/fox.glb', 'models/狐狸.glb', 'models/chengye-seated.glb', 'models/程野model.glb'],
  kongshui: ['models/fox.glb', 'models/狐狸.glb', 'models/silver-fish.glb', 'models/龙椅.glb'],
};
let previous, time = 0;
let frames = 0, fpsStart = performance.now(), sampledAct = null;
let started = false;
let actEntered = false;
let warmFrameId = 0;

function ensureStartActEntered() {
  if (actEntered) return;
  actEntered = true;
  manager.enter(start);
  if (landscape.mobile) boundMobileShadows(manager.current.scene);
  manager.phase = 'in';
  manager.opacity = 1;
  sampledAct = manager.currentId;
}

// 首幕核心资源齐备后在下载遮罩下并行构建场景、解码模型与编译着色器，不提前放行也不播音频
function warmStartAct() {
  if (started || actEntered) return;
  const tWarm = performance.now();
  ensureStartActEntered();
  let drewWarmFrame = false;
  const stepWarm = () => {
    warmFrameId = 0;
    if (started || !manager.current) return;
    if (document.hidden || contextLost) {
      warmFrameId = requestAnimationFrame(stepWarm);
      return;
    }
    const ready = manager.current.prepareRender?.() !== false;
    if (!ready) {
      warmFrameId = requestAnimationFrame(stepWarm);
      return;
    }
    if (!drewWarmFrame && manager.current.renderReady !== false) {
      drewWarmFrame = true;
      manager.current.scene.updateMatrixWorld(true);
      player.updateCamera(0);
      post.render(manager.current.scene, shotCamera ?? camera, manager.current.look, 0);
    }
    recordTiming('warmStart', start, performance.now() - tWarm);
  };
  warmFrameId = requestAnimationFrame(stepWarm);
}

function startGame() {
  if (started) return;
  started = true;
  if (warmFrameId) {
    cancelAnimationFrame(warmFrameId);
    warmFrameId = 0;
  }
  ensureStartActEntered();
  fpsStart = performance.now();
  renderer.setAnimationLoop((now) => {
    if (document.hidden || landscape.blocked || contextLost) {
      audio.stop();
      previous = undefined;
      return;
    }
    const frameTime = previous === undefined ? 0 : now - previous;
    const delta = Math.min(frameTime / 1000, 0.06);
    previous = now;
    time += delta;
    manager.update(delta, true, frameTime / 1000);
    audio.update(manager.currentId, player.position, 1 - Number(hud.veil.style.opacity || 0));
    if (sampledAct !== manager.currentId) {
      sampledAct = manager.currentId;
      resolution.startAct();
      if (landscape.mobile) boundMobileShadows(manager.current.scene);
    } else if (frameTime && manager.phase === 'idle') resolution.sample(frameTime);
    if (manager.current.renderReady !== false) post.render(manager.current.scene, shotCamera ?? camera, manager.current.look, time);
    frames++;
  });
  if (shot?.length === 4 && shot.every(Number.isFinite)) {
    const [x, z, yaw, pitch] = shot;
    setTimeout(() => { player.position.set(x, player.ground(x, z), z); player.shot.yaw = yaw; player.shot.pitch = pitch; }, 3000);
  }
}

window.__csya = {
  ready: true,
  manager,
  player,
  camera,
  renderer,
  assetCacheName: ASSET_CACHE_NAME,
  clearGameAssetCache,
  perf: getPerfReport,
  resolution: () => resolution.getState(),
  get backgroundPreload() { return backgroundPreload; },
  get started() { return started; },
  get contextLost() { return contextLost; },
  get contextLostCount() { return contextLostCount; },
  get contextRestoredCount() { return contextRestoredCount; },
};
window.__csya.fps = () => { const f = frames / ((performance.now() - fpsStart) / 1000); frames = 0; fpsStart = performance.now(); return f; };
renderer.info.autoReset = true;

void runDownloadGate({
  onReady: startGame,
  onWarmStart: warmStartAct,
  onBackgroundReady({ status }) { backgroundPreload = status; },
  priorityPaths: ACT_PRIORITY_ASSETS[start] ?? [],
  fastStart,
});
