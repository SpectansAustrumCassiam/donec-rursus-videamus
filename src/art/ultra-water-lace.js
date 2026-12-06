import { DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, RedFormat, RepeatWrapping } from 'three';

// Ultra-Water's tileable foam R channel (Humpalumps, MIT), including
// hash22 from David Hoskins' Hash without Sine (MIT).
// https://github.com/Humpalumps/Ultra-Water/blob/30ea65ecb0a66b137aa200d099965634bdd84d51/src/water/bakeTextures.js
const textureSize = 256;
let lacePixels;

function fract(value) {
  return value - Math.floor(value);
}

function voronoiLayer(period, offset = 0) {
  // A periodic one-cell gutter keeps wrapped world tiles seamless and avoids hashing each texel.
  const stride = period + 2;
  const points = new Float64Array(stride * stride * 2);
  for (let y = -1; y <= period; y++) {
    for (let x = -1; x <= period; x++) {
      const cellX = (x + period) % period;
      const cellY = (y + period) % period;
      let a = fract(cellX * .1031);
      let b = fract(cellY * .1030);
      let c = fract(cellX * .0973);
      const dot = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
      a += dot;
      b += dot;
      c += dot;
      const i = ((y + 1) * stride + x + 1) * 2;
      points[i] = x + fract((a + b) * c);
      points[i + 1] = y + fract((a + c) * b);
    }
  }

  return (u, v, nearest) => {
    const x = fract(u + offset / period) * period;
    const y = fract(v + offset / period) * period;
    const first = Math.floor(y) * stride + Math.floor(x);
    let f1 = Infinity;
    let f2 = Infinity;
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 3; column++) {
        const i = (first + row * stride + column) * 2;
        const dx = points[i] - x;
        const dy = points[i + 1] - y;
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < f1) {
          f2 = f1;
          f1 = distanceSquared;
        } else if (distanceSquared < f2) {
          f2 = distanceSquared;
        }
      }
    }
    nearest[0] = Math.sqrt(f1);
    nearest[1] = Math.sqrt(f2);
  };
}

function bakeLace() {
  const broad = voronoiLayer(9);
  const thin = voronoiLayer(23, .5);
  const bubbles = voronoiLayer(61);
  const a = [0, 0], b = [0, 0], c = [0, 0];
  const data = new Uint8Array(textureSize ** 2);
  for (let y = 0; y < textureSize; y++) {
    for (let x = 0; x < textureSize; x++) {
      const u = (x + .5) / textureSize;
      const v = (y + .5) / textureSize;
      broad(u, v, a);
      thin(u, v, b);
      bubbles(u, v, c);
      const lace = 1 - MathUtils.smoothstep(a[1] - a[0], 0, .22);
      const fine = 1 - MathUtils.smoothstep(b[1] - b[0], 0, .16);
      const bubble = 1 - MathUtils.smoothstep(c[0], .15, .55);
      const coverage = lace * .55 + fine * .3 + bubble * .25 + (1 - a[0]) * .25;
      data[y * textureSize + x] = Math.round(MathUtils.clamp(coverage * .85, 0, 1) * 255);
    }
  }
  return data;
}

export function createUltraWaterLace() {
  lacePixels ??= bakeLace();
  const texture = new DataTexture(lacePixels, textureSize, textureSize, RedFormat);
  texture.name = 'Ultra-Water foam lace';
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
