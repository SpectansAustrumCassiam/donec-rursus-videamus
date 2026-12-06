import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LOSSLESS_PACK } from '../src/lossless-pack-manifest.js';

const root = new URL('../', import.meta.url);
const distDir = new URL('dist/', root);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const parts = [];
for (const entry of LOSSLESS_PACK.entries) {
  const fileUrl = new URL(entry.path.split('/').map(encodeURIComponent).join('/'), distDir);
  const bytes = await readFile(fileUrl);
  if (bytes.byteLength !== entry.bytes) {
    throw new Error(`无损包字节数不匹配：${entry.path} (${bytes.byteLength} !== ${entry.bytes})`);
  }
  const actualHash = sha256(bytes);
  if (actualHash !== entry.sha256) {
    throw new Error(`无损包源文件哈希不匹配：${entry.path} (${actualHash} !== ${entry.sha256})`);
  }
  parts.push(bytes);
}

const rawConcat = Buffer.concat(parts);
const compressed = gzipSync(rawConcat, { level: 9 });
const outUrl = new URL(LOSSLESS_PACK.packPath, distDir);
await mkdir(dirname(outUrl.pathname), { recursive: true });
await writeFile(outUrl, compressed);

// Bit-for-bit round-trip verification of every single entry in the generated lossless pack
const restored = gunzipSync(compressed);
if (restored.byteLength !== rawConcat.byteLength) {
  throw new Error(`无损包解压总长度不匹配：${restored.byteLength} !== ${rawConcat.byteLength}`);
}
let offset = 0;
for (const entry of LOSSLESS_PACK.entries) {
  const slice = restored.subarray(offset, offset + entry.bytes);
  const hash = sha256(slice);
  if (hash !== entry.sha256) {
    throw new Error(`无损包解压回检哈希不匹配：${entry.path}`);
  }
  offset += entry.bytes;
}

console.log(
  `Lossless pack built in dist/${LOSSLESS_PACK.packPath}: ` +
  `${(rawConcat.byteLength / 1048576).toFixed(2)} MiB -> ${(compressed.byteLength / 1048576).toFixed(2)} MiB ` +
  `(${LOSSLESS_PACK.entries.length} entries, all SHA-256 verified)`
);
