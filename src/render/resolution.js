export function createResolutionBudget({ handheld = false, apply }) {
  // 提升桌面端与移动端上限画质（桌面最高 4K/2.25x，手机最高 2.0x 视网膜清晰度），并按实时帧率智能稳帧
  const maximumPixels = handheld ? 2_100_000 : 5_200_000;
  const maximumRatio = handheld ? 2.0 : 2.25;
  const maxDim = handheld ? 2560 : 3840;
  const floorRatio = handheld ? 0.85 : 1.0;

  let width = 0, height = 0, ceiling = 1, ratio = 1;
  let frames = [], stableWindows = 0, slowWindows = 0, cooldown = 0;

  function reset() {
    frames = [];
    stableWindows = slowWindows = 0;
    cooldown = 0;
  }

  function useRatio(value) {
    const next = Math.max(Math.min(floorRatio, ceiling), Math.min(value, ceiling));
    if (Math.abs(next - ratio) < 0.025) return;
    ratio = next;
    apply(width, height, ratio);
  }

  return {
    resize(w, h, deviceRatio) {
      if (w <= 0 || h <= 0) return;
      width = w;
      height = h;
      ceiling = Math.min(deviceRatio, maximumRatio, maxDim / Math.max(w, h), Math.sqrt(maximumPixels / (w * h)));
      ratio = Math.min(handheld ? 1.75 : 2.0, ceiling);
      reset();
      apply(width, height, ratio);
    },
    startAct() {
      reset();
      useRatio(handheld ? 1.75 : 2.0);
    },
    reset,
    sample(interval) {
      if (!width || !Number.isFinite(interval) || interval <= 0 || interval > 1000) {
        reset();
        return;
      }
      if (cooldown > 0) {
        cooldown -= interval;
        return;
      }
      frames.push(interval);
      if (frames.length < 48) return;
      frames.sort((a, b) => a - b);
      const median = frames[23], p90 = frames[43];
      frames = [];
      // 稳定接近满帧（< 17.8ms）时逐步升回满分辨率；持续掉帧（> 24ms）时平滑微调以稳住高帧率
      stableWindows = median < 17.8 && p90 < 20.5 ? stableWindows + 1 : 0;
      slowWindows = median > 24 || p90 > 31 ? slowWindows + 1 : 0;
      const next = slowWindows >= 2 ? ratio - 0.14 : stableWindows >= 2 ? ratio + 0.18 : ratio;
      if (next === ratio) return;
      useRatio(next);
      stableWindows = slowWindows = 0;
      cooldown = 1200;
    },
  };
}
