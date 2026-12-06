import { Texture, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Keep the original first draw for GPU warm-up. Afterward Three can skip
// rigid meshes outside each camera's view (main, reflection, or shadow).
export function cullRigidMeshesAfterFirstDraw(root) {
  root.traverse((mesh) => {
    const bounds = mesh.geometry?.boundingSphere;
    if (!mesh.isMesh || mesh.frustumCulled || mesh.isSkinnedMesh || mesh.isInstancedMesh
        || mesh.morphTargetInfluences?.length || !bounds
        || ![bounds.radius, bounds.center.x, bounds.center.y, bounds.center.z].every(Number.isFinite)) return;
    const onAfterRender = mesh.onAfterRender;
    mesh.onAfterRender = function (...args) {
      onAfterRender.apply(this, args);
      this.frustumCulled = true;
      this.onAfterRender = onAfterRender;
    };
  });
}

export const originalModels = Object.freeze({
  chengye: { mirror: 'chengye-seated.glb', original: '程野model.glb', label: '程野' },
  jiangan: { mirror: 'jiangan-standing.glb', original: '江岸 model.glb', label: '江岸' },
  fox: { mirror: 'fox.glb', original: '狐狸.glb', label: '狐狸' },
  potatoTree: { mirror: 'an-potato-tree.glb', original: '红枫树.glb', label: '土豆树' },
});

const pending = new Map();
const timeoutConfig = {
  responseMs: 20000,
  stallMs: 15000,
};

export function setModelTimeouts({ responseMs, stallMs } = {}) {
  if (Number.isFinite(responseMs) && responseMs > 0) timeoutConfig.responseMs = responseMs;
  if (Number.isFinite(stallMs) && stallMs > 0) timeoutConfig.stallMs = stallMs;
}

export function withTimeout(promise, label = '资源', ms = timeoutConfig.responseMs) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: 加载超时`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function readResponseWithStallTimeout(response, name, controller) {
  if (!response.body?.getReader) {
    let timer;
    try {
      return await Promise.race([
        response.arrayBuffer(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(`${name}: 下载超时`));
          }, timeoutConfig.stallMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  const reader = response.body.getReader();
  const contentLength = Number(response.headers?.get?.('content-length'));
  let preallocated = Number.isFinite(contentLength) && contentLength > 0 ? new Uint8Array(contentLength) : null;
  let chunks = preallocated ? null : [];
  let total = 0;
  let timer;
  const resetStallTimer = (onTimeout) => {
    clearTimeout(timer);
    timer = setTimeout(onTimeout, timeoutConfig.stallMs);
  };

  try {
    while (true) {
      const readResult = await new Promise((resolve, reject) => {
        resetStallTimer(() => {
          controller.abort();
          reader.cancel().catch(() => {});
          reject(new Error(`${name}: 下载中断或无响应`));
        });
        reader.read().then(resolve, reject);
      });
      if (readResult.done) break;
      const chunk = readResult.value;
      if (!chunk?.byteLength) continue;
      if (preallocated) {
        if (total + chunk.byteLength <= preallocated.byteLength) {
          preallocated.set(chunk, total);
          total += chunk.byteLength;
        } else {
          // 响应实际字节超过 Content-Length 时平滑回退到分片模式
          chunks = [preallocated.subarray(0, total), chunk];
          total += chunk.byteLength;
          preallocated = null;
        }
      } else {
        chunks.push(chunk);
        total += chunk.byteLength;
      }
    }
  } finally {
    clearTimeout(timer);
  }

  if (preallocated) {
    return total === preallocated.byteLength
      ? preallocated.buffer
      : preallocated.buffer.slice(0, total);
  }
  if (chunks.length === 1 && chunks[0].byteOffset === 0 && chunks[0].byteLength === chunks[0].buffer.byteLength) {
    return chunks[0].buffer;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
    chunks[i] = null;
  }
  return out.buffer;
}

function download(name, refresh = false) {
  const encoded = name.split('/').map(encodeURIComponent).join('/');
  const url = import.meta.env.BASE_URL + 'models/' + encoded;
  if (refresh || !pending.has(name)) {
    const controller = new AbortController();
    const request = (async () => {
      let responseTimer;
      let response;
      try {
        response = await Promise.race([
          fetch(url, { cache: refresh ? 'reload' : 'default', signal: controller.signal }),
          new Promise((_, reject) => {
            responseTimer = setTimeout(() => {
              controller.abort();
              reject(new Error(`${name}: 请求无响应超时`));
            }, timeoutConfig.responseMs);
          }),
        ]);
      } finally {
        clearTimeout(responseTimer);
      }
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return readResponseWithStallTimeout(response, name, controller);
    })();
    request.catch(() => {
      if (pending.get(name) === request) pending.delete(name);
    });
    pending.set(name, request);
  }
  return pending.get(name);
}

export function preloadModel(asset) {
  const name = import.meta.env.DEV || !asset.mirror ? asset.original : asset.mirror;
  download(name).catch(() => {});
}

export async function fetchGltf(asset, { refresh = false, loader = new GLTFLoader() } = {}) {
  const names = import.meta.env.DEV || !asset.mirror ? [asset.original] : [asset.mirror, asset.original];
  let lastError;
  for (const name of names) {
    const request = download(name, refresh);
    try {
      const data = await request;
      return await loader.parseAsync(data, loader.resourcePath);
    } catch (error) {
      console.warn(`加载${asset.label}失败（${name}）`, error);
      lastError = error;
    } finally {
      if (pending.get(name) === request) pending.delete(name);
    }
  }
  throw lastError ?? new Error(`加载${asset.label}失败`);
}

export function loadOriginalModel(asset, onLoad, loader = new GLTFLoader(), onError = null) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(retry) {
    const current = ++generation;
    state.error = null;
    state.ready = false;
    try {
      const model = await fetchGltf(asset, { refresh: retry, loader });
      if (generation !== current) return;
      state.error = null;
      onLoad(model);
      state.ready = true;
    } catch (error) {
      if (generation !== current) return;
      console.error(`初始化${asset.label}失败`, error);
      state.error = error;
      onError?.(error);
    }
  }

  start(false);
  return state;
}

export function createAsyncLoad(runner, { label = '资源', onError = null } = {}) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(isRetry) {
    const current = ++generation;
    state.error = null;
    state.ready = false;
    try {
      await runner({
        isRetry,
        isCancelled: () => generation !== current,
      });
      if (generation !== current) return;
      state.error = null;
      state.ready = true;
    } catch (error) {
      if (generation !== current) return;
      console.warn(`加载${label}失败`, error);
      state.error = error;
      onError?.(error);
    }
  }

  start(false);
  return state;
}

export function loadTrackedTexture(url, label, configure = null) {
  const texture = new Texture();
  configure?.(texture);
  const load = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const requestUrl = isRetry ? `${url}${url.includes('?') ? '&' : '?'}retry=${Date.now()}` : url;
    const loaded = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`${label}: 贴图加载超时`));
      }, timeoutConfig.responseMs);
      new TextureLoader().load(
        requestUrl,
        (tex) => {
          if (settled) { tex.dispose(); return; }
          settled = true;
          clearTimeout(timer);
          resolve(tex);
        },
        undefined,
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(`${label}: 贴图加载失败`));
        },
      );
    });
    if (isCancelled()) {
      loaded.dispose();
      return;
    }
    texture.image = loaded.image;
    configure?.(texture);
    texture.needsUpdate = true;
    loaded.dispose();
  }, { label });
  return { texture, load };
}

export function collectSceneTextures(root) {
  const textures = new Set();
  const collect = (value) => {
    if (value?.isTexture && value.image && !value.isRenderTargetTexture) textures.add(value);
  };
  root?.traverse?.((object) => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const property of Object.values(material)) collect(property);
      for (const uniform of Object.values(material.uniforms ?? {})) collect(uniform?.value);
    }
  });
  return [...textures];
}

export function prepareModels(hud, models) {
  const list = typeof models === 'function' ? models() : models;
  const waiting = list.filter(({ load }) => !load.ready);
  const failed = waiting.filter(({ load }) => load.error);
  const labels = [...new Set((failed.length ? failed : waiting).map(({ label }) => label))].join('、');
  hud?.setSceneLoading(
    !waiting.length ? null : failed.length ? `${labels}加载失败。` : `正在加载${labels}…`,
    failed.length ? () => failed.forEach(({ load }) => load.retry()) : null,
  );
  return !waiting.length;
}

export function createRenderGate({ hud, scene, renderer, camera, models, extraReady, extraGpuTasks = [] }) {
  let done = false;
  let textures = null;
  let textureIndex = 0;
  let compiled = false;
  let gpuError = null;
  let wasContextLost = false;

  function retryGpu() {
    gpuError = null;
    textures = null;
    textureIndex = 0;
    compiled = false;
    for (const task of extraGpuTasks) task?.retry?.();
  }

  return function prepareRender() {
    if (done) return true;
    const modelsReady = prepareModels(hud, models);
    if (!modelsReady) return false;
    if (extraReady && !extraReady()) {
      hud?.setSceneLoading('正在准备场景…', null);
      return false;
    }
    const contextLost = Boolean(renderer?.getContext?.()?.isContextLost?.());
    if (contextLost) {
      wasContextLost = true;
      textures = null;
      textureIndex = 0;
      compiled = false;
      hud?.setSceneLoading('图形上下文已中断，等待恢复…', retryGpu);
      return false;
    }
    if (wasContextLost) {
      wasContextLost = false;
      retryGpu();
    }
    if (gpuError) {
      hud?.setSceneLoading('画面准备失败。', retryGpu);
      return false;
    }
    for (const task of extraGpuTasks) {
      if (!task) continue;
      if (task.getError?.()) {
        hud?.setSceneLoading(`${task.label}画面准备失败。`, retryGpu);
        return false;
      }
      if (!task.prepare?.()) {
        if (task.getError?.()) {
          hud?.setSceneLoading(`${task.label}画面准备失败。`, retryGpu);
        } else {
          hud?.setSceneLoading(`正在准备${task.label}画面…`, null);
        }
        return false;
      }
    }
    if (!textures) {
      scene?.updateMatrixWorld(true);
      textures = renderer ? collectSceneTextures(scene) : [];
    }
    if (renderer && textureIndex < textures.length) {
      hud?.setSceneLoading('正在准备画面…', null);
      const start = performance.now();
      while (textureIndex < textures.length) {
        try {
          renderer.initTexture(textures[textureIndex]);
        } catch (error) {
          console.error('画面贴图准备失败', error);
          gpuError = error;
          hud?.setSceneLoading('画面贴图准备失败。', retryGpu);
          return false;
        }
        textureIndex++;
        if (performance.now() - start >= 4) return false;
      }
    }
    if (!compiled) {
      scene?.updateMatrixWorld(true);
      camera?.updateMatrixWorld?.(true);
      if (renderer && scene && camera) {
        try {
          renderer.compile(scene, camera);
        } catch (error) {
          console.error('画面着色器准备失败', error);
          gpuError = error;
          hud?.setSceneLoading('画面着色器准备失败。', retryGpu);
          return false;
        }
      }
      compiled = true;
      // 保持黑幕多渲染 1 帧，确保 GPU 已完成首帧绘制再淡入
      return false;
    }
    textures = null;
    done = true;
    hud?.setSceneLoading(null);
    return true;
  };
}
