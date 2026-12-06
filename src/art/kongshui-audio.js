// 《空水》程序化声景：
// - 极轻的远方空气底噪（越往白雾深处走越轻）
// - 浅水脚步声：整个世界最清楚、但依然轻柔的声音
// - 瀑布刻意完全静音，不创建任何瀑布声源

export function createKongshuiAudio() {
  let ctx = null;
  let master = null;
  let airGain = null;
  let noiseBuffer = null;
  let unlocked = false;
  let disposed = false;

  // 每 2–4 分钟（120–240 秒）飘来 1–2 个远方钢琴单音

  function ensureContext() {
    if (disposed || unlocked) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(ctx.destination);

      // 生成 3 秒柔和粉红/布朗噪声缓冲
      const length = Math.floor(ctx.sampleRate * 3);
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.32;
      }

      // 极轻的远方空气底噪
      const airSource = ctx.createBufferSource();
      airSource.buffer = noiseBuffer;
      airSource.loop = true;

      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'lowpass';
      airFilter.frequency.value = 240;
      airFilter.Q.value = 0.5;

      airGain = ctx.createGain();
      airGain.gain.value = 0.011;

      airSource.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(master);
      airSource.start();

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      unlocked = true;
    } catch {
      // 忽略浏览器音频上下文初始化限制
    }
  }

  function unlockHandler() {
    ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  window.addEventListener('pointerdown', unlockHandler, { passive: true });
  window.addEventListener('keydown', unlockHandler, { passive: true });

  // 踩进浅水时的极轻脚步声（轻微水膜轻拍 + 微弱水滴共鸣）
  function playFootstep(intensity = 1) {
    if (disposed || !ctx || ctx.state !== 'running' || !noiseBuffer) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, Math.max(0.25, intensity));

    // 1. 轻柔的水面拍击噪声
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const offset = Math.random() * 2.2;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950 + Math.random() * 380, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    filter.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055 * vol, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(now, offset, 0.2);

    // 2. 极轻的水滴上升音高共鸣
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = 520 + Math.random() * 260;
    osc.frequency.setValueAtTime(baseFreq, now + 0.01);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + 0.09);

    const dropGain = ctx.createGain();
    dropGain.gain.setValueAtTime(0.0001, now + 0.01);
    dropGain.gain.linearRampToValueAtTime(0.016 * vol, now + 0.022);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(dropGain);
    dropGain.connect(master);
    osc.start(now + 0.01);
    osc.stop(now + 0.12);
  }

  // 很远、很轻的钢琴单音
  function update(delta, distanceFromOrigin = 0) {
    if (disposed) return;

    // 越往远处白雾走，空气底噪越安静
    if (airGain && ctx && ctx.state === 'running') {
      const quietFactor = Math.max(0.25, 1 - Math.max(0, distanceFromOrigin - 40) / 100);
      airGain.gain.setTargetAtTime(0.011 * quietFactor, ctx.currentTime, 0.4);
    }

  }

  function dispose() {
    disposed = true;
    window.removeEventListener('pointerdown', unlockHandler);
    window.removeEventListener('keydown', unlockHandler);
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  }

  return {
    playFootstep,
    triggerDistantPhrase,
    update,
    dispose,
  };
}
