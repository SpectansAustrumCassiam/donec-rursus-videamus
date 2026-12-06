import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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
  const url = import.meta.env.BASE_URL + 'models/' + encodeURIComponent(name);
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

export function loadOriginalModel(asset, onLoad, loader = new GLTFLoader(), onError = null) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(retry) {
    const current = ++generation;
    state.error = null;
    const names = import.meta.env.DEV || !asset.mirror ? [asset.original] : [asset.mirror, asset.original];
    let lastError;
    for (const name of names) {
      const request = download(name, retry);
      let model;
      try {
        const data = await request;
        if (generation !== current) return;
        model = await loader.parseAsync(data, loader.resourcePath);
      } catch (error) {
        if (generation !== current) return;
        console.warn(`加载${asset.label}失败（${name}）`, error);
        lastError = error;
        continue;
      } finally {
        if (pending.get(name) === request) pending.delete(name);
      }
      if (generation !== current) return;
      state.error = null;
      try {
        onLoad(model);
        state.ready = true;
      } catch (error) {
        console.error(`初始化${asset.label}失败（${name}）`, error);
        state.error = error;
        onError?.(error);
      }
      return;
    }
    if (generation === current) {
      state.error = lastError;
      onError?.(lastError);
    }
  }

  start(false);
  return state;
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

export function createRenderGate({ hud, scene, renderer, camera, models, extraReady }) {
  let done = false;
  let textures = null;
  let textureIndex = 0;
  let compiled = false;

  return function prepareRender() {
    if (done) return true;
    const modelsReady = prepareModels(hud, models);
    if (!modelsReady) return false;
    if (extraReady && !extraReady()) {
      hud?.setSceneLoading('正在准备场景…', null);
      return false;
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
        } catch {}
        textureIndex++;
        if (performance.now() - start >= 4) return false;
      }
    }
    if (!compiled) {
      compiled = true;
      scene?.updateMatrixWorld(true);
      camera?.updateMatrixWorld?.(true);
      if (renderer && scene && camera) {
        try {
          renderer.compile(scene, camera);
        } catch {}
      }
      // 保持黑幕多渲染 1 帧，确保 GPU 已完成首帧绘制再淡入
      return false;
    }
    textures = null;
    done = true;
    hud?.setSceneLoading(null);
    return true;
  };
}
