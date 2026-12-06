export function createResolutionBudget({ handheld = false, apply }) {
  // 保持主画面真清晰（iPhone 横屏 844×390 DPR=3 初始 2.0x -> 1688×780，下限 1.5x -> 1266×585，
  // 绝不再降到 0.85x 的 717×332 / 480p 级糊画面）。
  const maximumPixels = handheld ? 2_800_000 : 5_200_000;
  const maximumRatio = handheld ? 2.0 : 2.25;
  const maxDim = handheld ? 2560 : 3840;
  const initialTarget = 2.0;

  let width = 0, height = 0, ceiling = 1, floorRatio = 1, ratio = 1;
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
      const dpr = Math.max(1, Number(deviceRatio) || 1);
      ceiling = Math.min(dpr, maximumRatio, maxDim / Math.max(w, h), Math.sqrt(maximumPixels / (w * h)));
      // 移动端高 DPR（如 iPhone DPR=2/3）将主画面下限锁在 1.5x（至少 ~1266×585），桌面锁在 1.0x
      floorRatio = handheld ? Math.min(ceiling, Math.min(dpr, 1.5)) : Math.min(ceiling, 1.0);
      ratio = Math.min(initialTarget, ceiling);
      reset();
      apply(width, height, ratio);
    },
    startAct() {
      reset();
      useRatio(Math.min(initialTarget, ceiling));
    },
    reset,
    getState() {
      return {
        width,
        height,
        ratio,
        floorRatio,
        ceiling,
        drawingWidth: Math.round(width * ratio),
        drawingHeight: Math.round(height * ratio),
      };
    },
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
      // 移动端按 30fps+ 实机稳态阈值微调（避免 35-40fps 就一路降糊），桌面保持 60fps 阈值
      const fastMed = handheld ? 25.0 : 17.8;
      const fastP90 = handheld ? 30.0 : 20.5;
      const slowMed = handheld ? 35.0 : 24.0;
      const slowP90 = handheld ? 45.0 : 31.0;
      stableWindows = median < fastMed && p90 < fastP90 ? stableWindows + 1 : 0;
      slowWindows = median > slowMed || p90 > slowP90 ? slowWindows + 1 : 0;
      const next = slowWindows >= 2
        ? ratio - (handheld ? 0.10 : 0.14)
        : stableWindows >= 2
          ? ratio + (handheld ? 0.14 : 0.18)
          : ratio;
      if (next === ratio) return;
      useRatio(next);
      stableWindows = slowWindows = 0;
      cooldown = handheld ? 2000 : 1200;
    },
  };
}
