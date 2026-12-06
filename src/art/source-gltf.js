import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const originalModels = Object.freeze({
  chengye: { mirror: 'chengye-seated.glb', original: '程野model.glb', label: '程野' },
  fox: { mirror: 'fox.glb', original: '狐狸.glb', label: '狐狸' },
  potatoTree: { mirror: 'an-potato-tree.glb', original: '红枫树.glb', label: '土豆树' },
});

const pending = new Map();

function download(name, refresh = false) {
  const url = import.meta.env.BASE_URL + 'models/' + encodeURIComponent(name);
  if (refresh || !pending.has(name)) {
    pending.set(name, fetch(url, { cache: refresh ? 'reload' : 'default' }).then(response => {
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return response.arrayBuffer();
    }));
  }
  return pending.get(name);
}

export function preloadModel(asset) {
  const name = import.meta.env.DEV ? asset.original : asset.mirror;
  download(name).catch(() => {});
}

export function loadOriginalModel(asset, onLoad, loader = new GLTFLoader()) {
  const state = { ready: false, error: null, retry: () => start(true), cancel };
  let generation = 0;

  function cancel() {
    generation++;
  }

  async function start(retry) {
    const current = ++generation;
    state.error = null;
    const names = import.meta.env.DEV ? [asset.original] : [asset.mirror, asset.original];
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
      }
      return;
    }
    if (generation === current) state.error = lastError;
  }

  start(false);
  return state;
}

export function prepareModels(hud, models) {
  const waiting = models.filter(({ load }) => !load.ready);
  const failed = waiting.filter(({ load }) => load.error);
  const labels = (failed.length ? failed : waiting).map(({ label }) => label).join('、');
  hud.setSceneLoading(
    !waiting.length ? null : failed.length ? `${labels}加载失败。` : `正在加载${labels}…`,
    failed.length ? () => failed.forEach(({ load }) => load.retry()) : null,
  );
  return !waiting.length;
}
