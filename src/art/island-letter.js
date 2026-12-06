import * as T from 'three';
import { ensureLetterFont } from './letter-font.js';
import { finalLetterSignature, finalLetterText } from './final-letter-text.js';
import './island-letter.css';

function makePaper() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d6bf93';
  ctx.fillRect(0, 0, 512, 512);
  let seed = 38;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  for (let i = 0; i < 14500; i++) {
    const x = 512 * random(), y = 512 * random(), length = 8 * random() + 1;
    ctx.strokeStyle = i % 4 === 0 ? '#755d3e' : '#f3dfb3';
    ctx.globalAlpha = .025 + .11 * random();
    ctx.lineWidth = .45 + .68 * random();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * .48, y - .8, x + length, y + 2.5 * (random() - .5));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

function paperFold(points, material, layer) {
  const shape = new T.Shape(points.map(([x,y]) => new T.Vector2(x,y)));
  const geometry = new T.ShapeGeometry(shape);
  const positions = geometry.attributes.position, uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, positions.getX(i) / .34 + .5, positions.getY(i) / .20 + .5);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new T.Mesh(geometry, material);
  mesh.position.y = layer;
  mesh.receiveShadow = true;
  return mesh;
}

export function createIslandLetter(scene, { ground, player, onClose }) {
  void ensureLetterFont();
  const root = new T.Group();
  root.name = '古式宣纸信封';
  root.position.set(.13, ground(.13, 1.8) + .012, 1.8);
  root.rotation.y = -.24;
  root.visible = false;
  scene.add(root);

  const paper = makePaper();
  const map = new T.CanvasTexture(paper);
  map.colorSpace = T.SRGBColorSpace;
  const material = (color) => new T.MeshStandardMaterial({ map, color, roughness:.91, side:T.DoubleSide });
  const base = material('#f2e6ca'), flap = material('#e5d3ad'), seam = material('#beaa87');
  root.add(paperFold([[-.167,-.096],[.157,-.099],[.168,.091],[-.16,.098]],base,0));
  root.add(paperFold([[-.161,.073],[-.093,.091],[-.072,-.098],[-.164,-.091]],seam,.001));
  root.add(paperFold([[-.160,.091],[-.092,.094],[-.078,-.093],[-.164,-.091]],flap,.002));
  root.add(paperFold([[.149,.090],[.073,.091],[.057,-.096],[.161,-.096]],seam,.003));
  root.add(paperFold([[.165,.090],[.080,.091],[.064,-.094],[.161,-.096]],base,.004));
  root.add(paperFold([[-.031,-.099],[.025,-.098],[.029,.094],[-.029,.095]],flap,.006));

  const reader = document.createElement('dialog');
  reader.className = 'story-letter-reader';
  reader.setAttribute('aria-label', '展开的信纸');
  const sheet = document.createElement('article');
  sheet.className = 'story-letter-sheet';
  sheet.style.setProperty('--letter-fibers', 'url('+paper.toDataURL()+')');
  const closeButton = document.createElement('button');
  closeButton.className = 'story-letter-close';
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', '收起信纸');
  closeButton.setAttribute('aria-keyshortcuts', 'E Escape');
  const keyLabel = document.createElement('kbd');
  keyLabel.setAttribute('aria-hidden', 'true');
  keyLabel.textContent = 'E';
  const closeLabel = document.createElement('span');
  closeLabel.textContent = '收起';
  closeButton.append(keyLabel, closeLabel);
  const writing = document.createElement('div');
  writing.className = 'story-letter-writing';
  writing.lang = 'zh-CN';
  const copy = document.createElement('p');
  copy.className = 'story-letter-copy';
  copy.textContent = finalLetterText;
  const signature = document.createElement('p');
  signature.className = 'story-letter-signature';
  signature.textContent = finalLetterSignature;
  writing.append(copy, signature);
  const pages = document.createElement('nav');
  pages.className = 'story-letter-pages';
  pages.setAttribute('aria-label', '信纸翻页');
  function pageButton(label, text, key) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-keyshortcuts', key);
    return button;
  }
  const nextPage = pageButton('下一页', '← 下一页', 'ArrowLeft');
  const previousPage = pageButton('上一页', '上一页 →', 'ArrowRight');
  pages.append(nextPage, previousPage);
  const swipeHint = document.createElement('p');
  swipeHint.className = 'story-letter-swipe';
  swipeHint.textContent = '向左滑动阅读';
  sheet.append(writing, closeButton, pages, swipeHint);
  const rotate = document.createElement('p');
  rotate.className = 'story-letter-landscape';
  rotate.setAttribute('role', 'status');
  rotate.textContent = '请横屏游玩';
  reader.append(sheet, rotate);
  document.body.append(reader);
  closeButton.addEventListener('click', () => reader.close());
  reader.addEventListener('close', onClose);

  const onPhone = () => document.documentElement.hasAttribute('data-game-mobile');
  const scrollLimit = () => Math.max(0, writing.scrollWidth - writing.clientWidth);
  function syncPages() {
    const offset = -writing.scrollLeft;
    previousPage.disabled = offset <= 1;
    nextPage.disabled = offset >= scrollLimit() - 1;
  }
  function turnPage(direction) {
    const column = parseFloat(getComputedStyle(writing).lineHeight);
    const visibleColumns = Math.floor(writing.clientWidth / column);
    const step = Math.max(1, visibleColumns - 1) * column;
    const target = T.MathUtils.clamp(-writing.scrollLeft + direction * step, 0, scrollLimit());
    writing.scrollLeft = -target;
    syncPages();
  }
  nextPage.addEventListener('click', () => turnPage(1));
  previousPage.addEventListener('click', () => turnPage(-1));
  writing.addEventListener('scroll', syncPages, { passive: true });
  const pageObserver = new ResizeObserver(syncPages);
  pageObserver.observe(writing);
  function handlePageKey(event) {
    if (!reader.open || onPhone() || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) turnPage(event.code === 'ArrowLeft' ? 1 : -1);
  }
  // At either end, the focused page button can become disabled and lose focus.
  document.addEventListener('keydown', handlePageKey, true);

  // Vertical-rl scrollLeft starts at zero on the right. A left swipe advances
  // by that same negative offset, even when a phone also has a mouse connected.
  let swipe;
  writing.addEventListener('pointerdown', event => {
    if (!onPhone() || event.pointerType !== 'touch' || !event.isPrimary) return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY,
      scroll: writing.scrollLeft, horizontal: false };
  });
  writing.addEventListener('pointermove', event => {
    if (swipe?.id !== event.pointerId) return;
    const dx = event.clientX - swipe.x;
    if (!swipe.horizontal) {
      const dy = event.clientY - swipe.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        swipe = undefined;
        return;
      }
      swipe.horizontal = true;
      writing.setPointerCapture(event.pointerId);
    }
    writing.scrollLeft = swipe.scroll + dx;
  });
  function endSwipe(event) {
    if (swipe?.id === event.pointerId) swipe = undefined;
  }
  writing.addEventListener('pointerup', endSwipe);
  writing.addEventListener('pointercancel', endSwipe);
  writing.addEventListener('lostpointercapture', event => {
    if (event.target === writing) endSwipe(event);
  });
  writing.addEventListener('wheel', event => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    writing.scrollLeft -= event.deltaY;
  }, { passive: false });

  const distance = () => Math.hypot(player.position.x-root.position.x, player.position.z-root.position.z);
  const interaction = {
    label:'阅读', anchor:root.position, focus:root.position,
    available:() => root.visible && !reader.open && distance() < 1.55,
    activate() {
      if (!interaction.available()) return;
      player.clearInput();
      player.enabled = false;
      if (document.pointerLockElement) document.exitPointerLock();
      reader.showModal();
      writing.scrollLeft = 0;
      syncPages();
      void ensureLetterFont().then(() => document.fonts.ready).then(() => { if (reader.open) syncPages(); });
    },
  };
  return {
    interaction,
    get reading() { return reader.open; },
    update() { if (!root.visible && distance() < 2.65) root.visible = true; },
    close() {
      if (!reader.open) return false;
      reader.close();
      return true;
    },
    dispose() {
      pageObserver.disconnect();
      document.removeEventListener('keydown', handlePageKey, true);
      reader.removeEventListener('close', onClose);
      reader.remove();
    },
  };
}
