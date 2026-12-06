// Build-time verified bit-for-bit lossless gzip pack for the 15 compressible original assets.
// Every unpacked entry matches the exact original file byte-for-byte (verified by SHA-256 at build time).
export const LOSSLESS_PACK = Object.freeze({
  packPath: 'assets/core-lossless-pack.gz',
  packBytes: 15108044,
  rawBytes: 66205820,
  entries: Object.freeze([
    { path: 'models/龙椅.glb', bytes: 54990720, sha256: 'efe96651aec658b9c33c350849f141e2cc3348968be77bfe8df79fddc29b82a3', contentType: 'model/gltf-binary' },
    { path: 'models/麻辣烫red.glb', bytes: 2350484, sha256: '2b5622fea844e9b437675bb634af9ebc4ad69ef1471f003506e55bbc6a784425', contentType: 'model/gltf-binary' },
    { path: 'models/麻辣烫blue.glb', bytes: 2350344, sha256: '729a8b12f2cefd4df616595fb8e0ad50c8113672cd03c28ee5669fc72d1d3fb9', contentType: 'model/gltf-binary' },
    { path: 'models/麻辣烫purple.glb', bytes: 2349592, sha256: '8ee9d2e550035ad199e25c92521e5b46302348f4d91b0fc692ebd528453042e0', contentType: 'model/gltf-binary' },
    { path: 'models/silver-fish.glb', bytes: 1004108, sha256: 'c62276937caa053743b13fa5129ccd917bd739c73b31ce4c436ff662b9fb6a68', contentType: 'model/gltf-binary' },
    { path: 'models/工具箱.glb', bytes: 1425836, sha256: '82777768dccfd2ebc5939703d2e1daffcf306993bbe22884473c880417ca7a39', contentType: 'model/gltf-binary' },
    { path: 'models/绿色按钮.glb', bytes: 73712, sha256: 'e343a2afa449dd2b8a14dfd92b37c7e9a5b0040fe55139ea4191cfb5fcc2a334', contentType: 'model/gltf-binary' },
    { path: 'models/钢蛋.glb', bytes: 1153448, sha256: '8c202b334070066d06288f8d67868cb7a8427e90d1ef72134c69fedc7f208004', contentType: 'model/gltf-binary' },
    { path: 'models/chinese_chandelier.bin', bytes: 293368, sha256: 'e0212905755edbe70777747ff3fd0bae9aec591a775e6ad505c239c713e57467', contentType: 'application/octet-stream' },
    { path: 'models/imperial-garden/wall-straight.glb', bytes: 11224, sha256: 'c456a6a9db0b68f82a21e1fd36d7441f0175cff00d666e90a30d75ddf684dca1', contentType: 'model/gltf-binary' },
    { path: 'models/imperial-garden/wall-corner.glb', bytes: 28976, sha256: '810db01cb82bcdb9eef9a3e6ff72c3b572b581958e5c247800bda87beab37516', contentType: 'model/gltf-binary' },
    { path: 'models/imperial-garden/walkway-bay.glb', bytes: 74356, sha256: '49e1ed0702ae9a3fbbf5df4b2a4fbbad049d95eccebaea9af637366ad8bfb841', contentType: 'model/gltf-binary' },
    { path: 'models/imperial-garden/walkway-corner.glb', bytes: 73736, sha256: '1413461c36d4db1b04e59812ddc96f89cc44d08050e648e754dc58b370e4d593', contentType: 'model/gltf-binary' },
    { path: 'models/imperial-garden/bench.glb', bytes: 10772, sha256: '0a76831b915b45bb7eb24e1f32a55f0f7d64ad46a9b9140d0f5f61edc4f3ffa2', contentType: 'model/gltf-binary' },
    { path: 'models/imperial-garden/roof-hip.glb', bytes: 15144, sha256: '5ed79358880347622e9c295f768ea1bcd4e9b60475e2351f60479c4da0b423f9', contentType: 'model/gltf-binary' },
  ]),
});
