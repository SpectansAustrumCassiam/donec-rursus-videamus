// 分段耗时记录（仅留调试日志与 window.__csya.perf，不暴露到玩家 UI）
const MAX_ENTRIES = 120;
const entries = [];
const totals = Object.create(null);

export function recordTiming(stage, label, ms, extra = null) {
  if (!Number.isFinite(ms)) return;
  const rounded = Math.round(ms * 10) / 10;
  totals[stage] = Math.round(((totals[stage] || 0) + rounded) * 10) / 10;
  entries.push({
    stage,
    label,
    ms: rounded,
    at: Math.round(performance.now()),
    ...(extra ? { extra } : {}),
  });
  if (entries.length > MAX_ENTRIES) entries.shift();
}

export function getPerfReport() {
  return {
    totals: { ...totals },
    recent: entries.slice(-40),
  };
}

export function resetPerfReport() {
  entries.length = 0;
  for (const key of Object.keys(totals)) delete totals[key];
}
