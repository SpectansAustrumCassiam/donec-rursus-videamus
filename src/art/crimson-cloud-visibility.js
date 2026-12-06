import { MathUtils } from 'three';

const turn = 2 * Math.PI;
const fract = x => x - Math.floor(x);

export function createCrimsonSunVisibility(noise, direction, radius, clock) {
  const { data, width, height } = noise.image;
  const at = (x, y, channel) => data[4 * (y * width + x) + channel] / 255;
  // Match the sky's linear, repeating noise texture at the scale of the solar disc.
  function sample(x, y, channel) {
    const u = fract(x) * width - .5, v = fract(y) * height - .5;
    const left = (Math.floor(u) + width) % width, top = (Math.floor(v) + height) % height;
    const right = (left + 1) % width, bottom = (top + 1) % height;
    return MathUtils.lerp(
      MathUtils.lerp(at(left, top, channel), at(right, top, channel), fract(u)),
      MathUtils.lerp(at(left, bottom, channel), at(right, bottom, channel), fract(u)),
      fract(v));
  }

  const rays = [];
  const bearing = Math.atan2(direction.x, -direction.z);
  const size = Math.tan(radius);
  for (let row = 0; row < 4; row++) {
    const up = (row + .5) / 4;
    for (let column = -3; column <= 3; column++) {
      const across = column / 3.5;
      const radial = across * across + up * up;
      if (radial >= 1) continue;
      rays.push({
        longitude: (bearing + Math.atan(across * size)) / turn + .5,
        altitude: up * size / Math.sqrt(1 + radial * size * size),
        weight: .55 + .45 * Math.sqrt(1 - radial),
      });
    }
  }
  const total = rays.reduce((sum, ray) => sum + ray.weight, 0);
  let lastTime, visibility = 1;
  return {
    get value() {
      if (clock.value === lastTime) return visibility;
      lastTime = clock.value;
      const advected = fract(lastTime / 60);
      let light = 0;
      for (const { longitude, altitude, weight } of rays) {
        const cloudX = longitude * 5 - advected;
        const cloudY = altitude * 1.92 + .23;
        const eddyX = sample(cloudX + .31, cloudY * .6 + .31, 0) - .5;
        const eddyY = sample(cloudX + .31, cloudY * .6 + .31, 1) - .5;
        const x = cloudX + eddyX * .058, y = cloudY + eddyY * .22;
        const broad = sample(x, y, 0);
        const fine = sample(x * 3 + .26, y * 2.9 + .26, 1);
        const bank = MathUtils.smoothstep(.79 * broad + .21 * fine, .435, .635);
        const bankMask = MathUtils.smoothstep(altitude, .025, .13);
        const opacity = bank * bankMask * .94;
        light += weight * (1 - opacity);
      }
      // Visual cloud alpha is soft near the horizon. Use the covered fraction
      // to attenuate direct sunlight more strongly than the surrounding sky.
      const cloudCover = 1 - light / total;
      visibility = 1 - .82 * MathUtils.smoothstep(cloudCover, .025, .18);
      return visibility;
    },
  };
}
