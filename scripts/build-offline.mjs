import { createHash } from 'node:crypto';
import { originalModels } from '../src/art/source-gltf.js';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// A classic inline script also runs when the player opens the HTML from Finder.
const root = new URL('../', import.meta.url);
const template = await readFile(new URL('index.html', root), 'utf8');
const entry = fileURLToPath(new URL('src/main.js', root));
const result = await build({
  root: fileURLToPath(root),
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    minify: 'esbuild',
    lib: { entry, formats: ['iife'], name: 'IslandStory' },
  },
});
const files = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output);
const script = files.find(file => file.type === 'chunk' && file.isEntry);
const style = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
if (!script || !style || script.imports.length || script.dynamicImports.length) {
  throw new Error('The offline edition needs a complete script and stylesheet.');
}

const letterFontBytes = await readFile(new URL('public/fonts/story-guange.woff2', root));
const offlineFontCss = `@font-face{font-family:"Story Guange";src:url("data:font/woff2;base64,${letterFontBytes.toString('base64')}") format("woff2");font-style:normal;font-weight:400;font-display:swap;}`;

const offline = template
  .replace('</head>', () => `<style>${offlineFontCss}${style.source}</style>\n  </head>`)
  .replace('<script type="module" src="/src/main.js"></script>', () =>
    `<script>${script.code.replace(/<\/script/gi, '<\\/script')}</script>`);
await writeFile(new URL('dist/play.html', root), offline);
console.log('Offline edition built in dist/play.html');

await cp(new URL('THIRD-PARTY-LICENSES/', root), new URL('dist/licenses/', root), { recursive: true });
await cp(new URL('LICENSE', root), new URL('dist/LICENSE', root));

for (const { original, mirror } of Object.values(originalModels)) {
  const source = new URL('public/models/' + encodeURIComponent(original), root);
  const destination = new URL('dist/models/' + mirror, root);
  await cp(source, destination);
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const hash = digest(await readFile(source));
  if (hash !== digest(await readFile(destination))) throw new Error(`模型镜像校验失败：${mirror}`);
  console.log(`${mirror} SHA-256 ${hash}`);
}
