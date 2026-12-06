import { readCachedAsset } from '../asset-cache.js';
import { fetchAsset } from './source-gltf.js';

let letterFontPromise = null;

export function ensureLetterFont({
  base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './',
  force = false,
} = {}) {
  if (globalThis.location?.protocol === 'file:') return Promise.resolve(true);
  if (typeof globalThis.FontFace !== 'function' || !globalThis.document?.fonts) {
    return Promise.resolve(false);
  }
  if (letterFontPromise && !force) return letterFontPromise;

  const fontUrl = base + 'fonts/story-guange.woff2';
  const task = (async () => {
    let bytes = await readCachedAsset(fontUrl);
    if (!bytes) {
      bytes = await fetchAsset(fontUrl, '信纸字体', { asBlob: false, storeInCache: true });
    }
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) return false;
    const face = new FontFace('Story Guange', bytes, {
      style: 'normal',
      weight: '400',
      display: 'swap',
    });
    await face.load();
    document.fonts.add(face);
    return true;
  })().catch((error) => {
    console.warn('信纸字体加载失败', error);
    if (letterFontPromise === task) letterFontPromise = null;
    return false;
  });
  letterFontPromise = task;
  return task;
}
