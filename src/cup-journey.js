export const CUP_JOURNEY_KEY = 'csya_cup_journey_v1';

const destinations = Object.freeze({ red: 'beach_jiangan', blue: 'snow', purple: 'garden' });
const endings = Object.freeze({ ...destinations, red: 'an' });
const isColor = id => typeof id === 'string' && Object.hasOwn(destinations, id);

export function createCupJourney({ persistent = true, storage } = {}) {
  let colors = [];
  let scene = null;
  try {
    if (persistent) {
      storage ??= globalThis.localStorage;
      const saved = JSON.parse(storage?.getItem(CUP_JOURNEY_KEY) ?? 'null');
      if (Array.isArray(saved?.colors)) {
        const savedColors = [...new Set(saved.colors.filter(isColor))];
        const last = savedColors.at(-1);
        // A completed playthrough stays on the end card in its own tab,
        // but opening the game again begins a fresh trip.
        if ((last && (saved.scene === destinations[last] || saved.scene === endings[last])) ||
            (saved.scene === 'storm_island' && savedColors.length === 3) ||
            (saved.scene === 'kongshui' && savedColors.length < 3)) {
          colors = savedColors;
          scene = saved.scene;
        }
      }
    }
  } catch {}

  const eatenCups = new Set(colors);

  function setScene(next) {
    scene = next;
    if (!persistent) return;
    try { storage?.setItem(CUP_JOURNEY_KEY, JSON.stringify({ colors, scene })); } catch {}
  }

  function isAtBranchEnd(color, act) {
    return color === colors.at(-1) && act === scene && endings[color] === act;
  }

  return {
    eatenCups,
    get colors() { return colors.slice(); },
    get resumeAct() { return scene; },
    enter(act) {
      if (act === 'kongshui' && colors.length < 3 ||
          act === 'an' && scene === 'beach_jiangan' ||
          act === 'storm_island' && colors.length === 3) setScene(act);
    },
    finish() {
      if (scene === 'storm_island' && colors.length === 3) setScene('ending');
    },
    select(color, act = 'kongshui') {
      if (scene !== act || (act !== 'kongshui' && !isAtBranchEnd(colors.at(-1), act)) ||
          !isColor(color) || eatenCups.has(color) || colors.length >= 3) return null;
      colors.push(color);
      eatenCups.add(color);
      setScene(destinations[color]);
      return scene;
    },
    isFinalAt: (color, act) => colors.length === 3 && isAtBranchEnd(color, act),
    canReturnAt: (color, act) => colors.length < 3 && isAtBranchEnd(color, act),
  };
}
