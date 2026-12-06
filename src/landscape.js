import './landscape.css';

export function createLandscape({ player, resize }) {
  const mobile = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse), (any-pointer: coarse)').matches;
  let blocked = false;
  if (!mobile) return { get blocked() { return false; }, mobile };

  const html = document.documentElement;
  html.setAttribute('data-game-mobile', '');
  const label = document.createElement('p');
  label.id = 'game-portrait-hint';
  label.setAttribute('role','status');
  label.textContent = '请横屏游玩';
  document.body.append(label);

  const viewport = window.visualViewport;
  let lastWidth = 0, lastHeight = 0;
  let letterScroll = 0;
  function measure() {
    const width = Math.round(viewport?.width ?? innerWidth);
    const height = Math.round(viewport?.height ?? innerHeight);
    const wasBlocked = blocked;
    blocked = height > width;
    html.toggleAttribute('data-game-portrait', blocked);
    html.style.setProperty('--game-width', width + 'px');
    html.style.setProperty('--game-height', height + 'px');
    html.style.setProperty('--game-left', Math.round(viewport?.offsetLeft ?? 0) + 'px');
    html.style.setProperty('--game-top', Math.round(viewport?.offsetTop ?? 0) + 'px');
    if (wasBlocked !== blocked) {
      player.clearInput();
      if (!blocked) {
        const writing = document.querySelector('.story-letter-reader[open] .story-letter-writing');
        if (writing) {
          const restore = letterScroll;
          requestAnimationFrame(() => { writing.scrollLeft = restore; });
        }
      }
    }
    if (!blocked && (wasBlocked || width !== lastWidth || height !== lastHeight)) resize();
    lastWidth = width;
    lastHeight = height;
  }
  document.addEventListener('scroll', event => {
    if (!blocked && event.target.matches?.('.story-letter-writing')) letterScroll = event.target.scrollLeft;
  }, true);
  window.addEventListener('resize', measure);
  screen.orientation?.addEventListener('change', () => {
    player.clearInput();
    requestAnimationFrame(measure);
  });
  viewport?.addEventListener('resize', measure);
  viewport?.addEventListener('scroll', measure);
  measure();
  return { get blocked() { return blocked; }, mobile };
}

export function boundMobileShadows(scene) {
  scene.traverse(object => {
    const size = object.shadow?.mapSize;
    if (size) size.set(Math.min(size.x, 1024), Math.min(size.y, 1024));
  });
}
