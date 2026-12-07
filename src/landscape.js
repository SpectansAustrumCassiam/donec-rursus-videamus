import './landscape.css';

export function createLandscape({ player, resize }) {
  const mobile = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse), (any-pointer: coarse)').matches;
  let blocked = false;
  if (!mobile) return { get blocked() { return false; }, mobile };

  const html = document.documentElement;
  html.setAttribute('data-game-mobile', '');
  const label = document.createElement('div');
  label.id = 'game-portrait-hint';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.textContent = '请横屏游玩';
  const proceed = document.createElement('button');
  proceed.type = 'button';
  proceed.textContent = '继续游玩';
  label.append(message, proceed);
  document.body.append(label);

  const viewport = window.visualViewport;
  const orientation = window.screen?.orientation;
  const wide = matchMedia('(orientation: landscape)');
  let allowPortrait = false;
  let measureFrame = 0;
  let orientationTimers = [];
  proceed.addEventListener('click', () => {
    allowPortrait = true;
    measure();
  });
  let lastWidth = 0, lastHeight = 0;
  let letterScroll = 0;
  function measure() {
    const layoutWidth = window.innerWidth || html.clientWidth || 1;
    const layoutHeight = window.innerHeight || html.clientHeight || 1;
    const visualWidth = viewport?.width > 0 ? viewport.width : layoutWidth;
    const visualHeight = viewport?.height > 0 ? viewport.height : layoutHeight;
    // Android WebViews can report the new layout before VisualViewport catches up.
    const staleVisual = layoutWidth > layoutHeight && visualHeight >= visualWidth;
    const width = Math.max(1, Math.round(staleVisual ? layoutWidth : visualWidth));
    const height = Math.max(1, Math.round(staleVisual ? layoutHeight : visualHeight));
    const angle = window.orientation;
    const reportedLandscape = orientation?.type?.startsWith('landscape') ||
      (!orientation?.type && (angle === 90 || angle === -90 || angle === 270));
    const wasBlocked = blocked;
    blocked = !allowPortrait && height >= width && !wide.matches && !reportedLandscape;
    html.toggleAttribute('data-game-portrait', blocked);
    html.style.setProperty('--game-width', width + 'px');
    html.style.setProperty('--game-height', height + 'px');
    html.style.setProperty('--game-left', Math.round(staleVisual ? 0 : (viewport?.offsetLeft ?? 0)) + 'px');
    html.style.setProperty('--game-top', Math.round(staleVisual ? 0 : (viewport?.offsetTop ?? 0)) + 'px');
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
  function scheduleMeasure() {
    if (measureFrame) return;
    measureFrame = requestAnimationFrame(() => {
      measureFrame = 0;
      measure();
    });
  }
  function settleOrientation() {
    player.clearInput();
    scheduleMeasure();
    for (const timer of orientationTimers) clearTimeout(timer);
    orientationTimers = [120, 350, 700].map(delay => setTimeout(scheduleMeasure, delay));
  }
  window.addEventListener('resize', scheduleMeasure);
  window.addEventListener('orientationchange', settleOrientation);
  window.addEventListener('pageshow', settleOrientation);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) settleOrientation();
  });
  orientation?.addEventListener?.('change', settleOrientation);
  if (wide.addEventListener) wide.addEventListener('change', settleOrientation);
  else wide.addListener?.(settleOrientation);
  viewport?.addEventListener('resize', scheduleMeasure);
  viewport?.addEventListener('scroll', scheduleMeasure);
  measure();
  return { get blocked() { return blocked; }, mobile };
}

export function boundMobileShadows(scene) {
  scene.traverse(object => {
    const size = object.shadow?.mapSize;
    if (size) size.set(Math.min(size.x, 1024), Math.min(size.y, 1024));
  });
}
