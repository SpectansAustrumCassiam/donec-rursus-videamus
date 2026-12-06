import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { getGameAssetManifest } from '../src/asset-cache.js';

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MiB raw chunk
const CHUNK_THRESHOLD = 4 * 1024 * 1024; // chunk assets >= 4 MiB

const root = new URL('../', import.meta.url);
const distDir = new URL('dist/', root);
const chunksDir = new URL('dist/assets/chunks/', root);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function contentTypeFor(p) {
  if (p.endsWith('.glb')) return 'model/gltf-binary';
  if (p.endsWith('.jpg') || p.endsWith('.jpeg')) return 'image/jpeg';
  if (p.endsWith('.png')) return 'image/png';
  if (p.endsWith('.webp')) return 'image/webp';
  if (p.endsWith('.woff2')) return 'font/woff2';
  return 'application/octet-stream';
}

await rm(chunksDir, { recursive: true, force: true });
await mkdir(chunksDir, { recursive: true });

const manifest = getGameAssetManifest({ base: '/', isDev: false });
const files = {};
const writtenChunks = new Map();
let totalRawChunked = 0;
let totalWireChunked = 0;

for (const item of manifest) {
  const fileUrl = new URL(item.path.split('/').map(encodeURIComponent).join('/'), distDir);
  const raw = await readFile(fileUrl);
  if (raw.byteLength < CHUNK_THRESHOLD) continue;

  const fileHash = sha256(raw);
  const chunks = [];
  totalRawChunked += raw.byteLength;

  for (let offset = 0; offset < raw.byteLength; offset += CHUNK_SIZE) {
    const slice = raw.subarray(offset, Math.min(offset + CHUNK_SIZE, raw.byteLength));
    const chunkHash = sha256(slice);
    let meta = writtenChunks.get(chunkHash);
    if (!meta) {
      const gz = gzipSync(slice, { level: 9 });
      const useGz = gz.byteLength < slice.byteLength * 0.85;
      const payload = useGz ? gz : slice;
      const ext = useGz ? 'gz' : 'bin';
      const relPath = `assets/chunks/${chunkHash.slice(0, 16)}.${ext}`;
      await writeFile(new URL(relPath, distDir), payload);
      meta = {
        key: chunkHash.slice(0, 16),
        path: relPath,
        sha256: chunkHash,
        rawBytes: slice.byteLength,
        wireBytes: payload.byteLength,
        gz: useGz,
      };
      writtenChunks.set(chunkHash, meta);
      totalWireChunked += payload.byteLength;
    }
    chunks.push(meta);
  }

  // Round-trip bit-for-bit verification of every chunk & full reassembled file
  const restoredParts = [];
  for (const c of chunks) {
    const onDisk = await readFile(new URL(c.path, distDir));
    const decoded = c.gz ? gunzipSync(onDisk) : onDisk;
    if (decoded.byteLength !== c.rawBytes || sha256(decoded) !== c.sha256) {
      throw new Error(`分块校验失败：${item.path} -> ${c.path}`);
    }
    restoredParts.push(decoded);
  }
  const reassembled = Buffer.concat(restoredParts);
  if (reassembled.byteLength !== raw.byteLength || sha256(reassembled) !== fileHash) {
    throw new Error(`重组文件哈希不匹配：${item.path}`);
  }

  files[item.path] = {
    path: item.path,
    bytes: raw.byteLength,
    sha256: fileHash,
    contentType: contentTypeFor(item.path),
    chunks,
  };
}

const chunkManifest = {
  version: 'v1-9227075',
  chunkSize: CHUNK_SIZE,
  files,
};
await writeFile(new URL('dist/assets/chunk-manifest.json', root), JSON.stringify(chunkManifest));

console.log(
  `Built ${writtenChunks.size} content-addressed chunks for ${Object.keys(files).length} large assets: ` +
  `${(totalRawChunked / 1048576).toFixed(2)} MiB raw -> ${(totalWireChunked / 1048576).toFixed(2)} MiB wire ` +
  `(all chunk & reassembled file SHA-256 verified)`
);
