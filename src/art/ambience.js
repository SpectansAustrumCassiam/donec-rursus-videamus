import { ridgeDistance } from './island-ridge.js';

const bands = [[48, 260, 0], [290, 1700, .731], [55, 460, 2.193], [420, 1380, 2.924]];
const swell = (time, rate, offset = 0) => .5 + .5 * Math.sin(time * rate + offset);

function sceneLevels(act, position, now) {
  if (act === 'storm_island') {
    const coast = Math.exp(-Math.max(0, ridgeDistance(position.x, position.z)) / 5.2);
    const wave = swell(now, .91) ** 2 * (.72 + .28 * swell(now, .29));
    const wash = swell(now, .91, -.46) ** 3;
    return [coast * (.10 + .34 * wave), coast * (.018 + .12 * wash) * 1.16, 0, 0];
  }
  if (act === 'snow') {
    const gust = swell(now, 1.03) ** 2 * (.52 + .48 * swell(now, .32, 2));
    return [0, 0, .15 + .44 * gust, .015 + .12 * gust];
  }
  return [0, 0, 0, 0];
}

export function createAmbienceMix(context) {
  const output = context.createGain();
  output.gain.value = 0;
  output.connect(context.destination);
  const noise = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const lanes = bands.map(([low, high, offset]) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const highpass = context.createBiquadFilter(), lowpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    lowpass.type = 'lowpass';
    highpass.Q.value = lowpass.Q.value = Math.SQRT1_2;
    highpass.frequency.value = low;
    lowpass.frequency.value = high;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(highpass).connect(lowpass).connect(gain).connect(output);
    source.start(0, offset);
    return gain.gain;
  });
  return {
    setScene(act, position, visibility, now) {
      output.gain.setTargetAtTime(visibility, now, .17);
      sceneLevels(act, position, now).forEach((gain, index) => lanes[index].setTargetAtTime(gain, now, .15));
    },
    stop(now) {
      output.gain.setTargetAtTime(0, now, .055);
      for (const lane of lanes) lane.setTargetAtTime(0, now, .12);
    },
  };
}

export function createAmbience() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  let context, mix, nextUpdate = 0;

  function unlock(event) {
    if (!Audio || !event.isTrusted) return;
    if (!context) {
      context = new Audio();
      mix = createAmbienceMix(context);
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  }

  window.addEventListener('pointerup', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });

  return {
    update(act, position, visibility) {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      if (now < nextUpdate) return;
      nextUpdate = now + .075;
      mix.setScene(act, position, visibility, now);
    },
    stop() {
      if (context) mix.stop(context.currentTime);
    },
  };
}
