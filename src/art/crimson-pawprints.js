import { DataTexture, MathUtils } from 'three';

const tileMeters = .75;
const tileSize = 128;
const atlasColumns = 16;
const atlasSize = atlasColumns * tileSize;
const texelMeters = tileMeters / tileSize;
const tilesX = 78, tilesZ = 51;
const minTileX = -38, minTileZ = -23;
const depthMeters = .009;
const lifetime = 30;
const ticksPerSecond = 4;
const boundsRadius = .074;

// Across and ahead of the planted sole, in metres: pad first, then four toes.
const depressions = [
  [0, -.020, .028, .023, 1],
  [-.033, .017, .010, .014, .75],
  [-.011, .035, .009, .016, .80],
  [.011, .035, .009, .016, .80],
  [.033, .017, .010, .014, .75],
];

export const crimsonPawprintRelief = /* glsl */ `
  uniform sampler2D uPawPages, uPawDents;
  uniform float uPawLastContact;

  float pawDentHeight(vec2 world) {
    vec2 pages = world / ${tileMeters};
    vec2 tile = floor(pages) - vec2(${minTileX}., ${minTileZ}.);
    if (any(lessThan(tile, vec2(0.))) || any(greaterThanEqual(tile, vec2(${tilesX}., ${tilesZ}.)))) return 0.;
    vec3 page = texture2D(uPawPages, (tile + .5) / vec2(${tilesX}., ${tilesZ}.)).rgb;
    if (page.b < .5) return 0.;
    vec2 atlasPage = floor(page.rg * 255. + .5);
    vec4 sampleDent = texture2D(uPawDents, (atlasPage + fract(pages)) / ${atlasColumns}.);
    if (sampleDent.r <= 0.) return 0.;
    vec3 stampTime = floor(sampleDent.gba * 255. + .5);
    float born = dot(stampTime, vec3(65536., 256., 1.)) / ${ticksPerSecond}.;
    float age = uSandTime - born;
    float fade = 1. - smoothstep(4., ${lifetime}., age);
    return -sampleDent.r * ${depthMeters} * fade;
  }
`;

function impressionDepth(x, forward) {
  let depth = 0;
  for (const [cx, cz, rx, rz, strength] of depressions) {
    const r = ((x - cx) / rx) ** 2 + ((forward - cz) / rz) ** 2;
    if (r < 1) depth = Math.max(depth, strength * (1 - MathUtils.smoothstep(r, .04, 1)));
  }
  return depth;
}

export function createCrimsonPawprints(clock) {
  const slots = new Map();
  const pageData = new Uint8Array(tilesX * tilesZ * 4);
  const dentData = new Uint8Array(atlasSize * atlasSize * 4);
  const pages = new DataTexture(pageData, tilesX, tilesZ);
  const dents = new DataTexture(dentData, atlasSize, atlasSize);
  pages.name = 'Pawprint tile directory';
  dents.name = 'Pawprint height field';
  pages.needsUpdate = dents.needsUpdate = true;
  const lastContact = { value: -lifetime };

  function pageIndex(column, row) {
    const x = column - minTileX, z = row - minTileZ;
    return x >= 0 && x < tilesX && z >= 0 && z < tilesZ ? x + z * tilesX : -1;
  }

  function pageOffset(slot) {
    return 4 * tileSize * ((slot % atlasColumns) + Math.floor(slot / atlasColumns) * atlasSize);
  }

  function acquirePage(index, now) {
    let page = slots.get(index);
    if (!page) {
      let slot = slots.size;
      if (slot === atlasColumns ** 2) {
        let oldestKey, oldest = Infinity;
        for (const [key, value] of slots) {
          if (value.lastTouched < oldest) {
            oldestKey = key;
            oldest = value.lastTouched;
          }
        }
        slot = slots.get(oldestKey).slot;
        slots.delete(oldestKey);
        pageData[4 * oldestKey + 2] = 0;
        const origin = pageOffset(slot);
        for (let row = 0; row < tileSize; row++) {
          const start = origin + row * atlasSize * 4;
          dentData.fill(0, start, start + tileSize * 4);
          dents.addUpdateRange(start, tileSize * 4);
        }
      }
      page = { slot, lastTouched: now };
      slots.set(index, page);
      pageData.set([slot % atlasColumns, Math.floor(slot / atlasColumns), 255, 0], 4 * index);
      pages.needsUpdate = true;
    }
    page.lastTouched = now;
    return page.slot;
  }

  function addPawPrint({ x, z, heading, paw }) {
    if (![x, z, heading].every(Number.isFinite)) return;
    const time = clock.value;
    const tick = Math.min(0xffffff, Math.floor(time * ticksPerSecond));
    const high = tick >> 16, middle = (tick >> 8) & 255, low = tick & 255;
    const rearScale = paw?.startsWith('h') ? .94 : 1;
    const cosine = Math.cos(heading) / rearScale, sine = Math.sin(heading) / rearScale;
    let stamped = false;
    for (let row = Math.floor((z - boundsRadius) / tileMeters); row <= Math.floor((z + boundsRadius) / tileMeters); row++) {
      for (let col = Math.floor((x - boundsRadius) / tileMeters); col <= Math.floor((x + boundsRadius) / tileMeters); col++) {
        const index = pageIndex(col, row);
        if (index < 0) continue;
        const x0 = col * tileMeters, z0 = row * tileMeters;
        const xmin = Math.max(0, Math.floor((x - boundsRadius - x0) / texelMeters));
        const xmax = Math.min(tileSize - 1, Math.ceil((x + boundsRadius - x0) / texelMeters));
        const zmin = Math.max(0, Math.floor((z - boundsRadius - z0) / texelMeters));
        const zmax = Math.min(tileSize - 1, Math.ceil((z + boundsRadius - z0) / texelMeters));
        let origin;
        for (let py = zmin; py <= zmax; py++) {
          const dz = z0 + (py + .5) * texelMeters - z;
          let first = Infinity, last = -Infinity;
          for (let px = xmin; px <= xmax; px++) {
            const dx = x0 + (px + .5) * texelMeters - x;
            const depth = Math.round(255 * impressionDepth(cosine * dx - sine * dz, -sine * dx - cosine * dz));
            if (!depth) continue;
            origin ??= pageOffset(acquirePage(index, time));
            const offset = origin + 4 * (px + py * atlasSize);
            dentData[offset] = depth;
            dentData[offset + 1] = high;
            dentData[offset + 2] = middle;
            dentData[offset + 3] = low;
            first = Math.min(first, px);
            last = px;
          }
          if (first < Infinity) {
            dents.addUpdateRange(origin + 4 * (first + py * atlasSize), 4 * (last + 1 - first));
            stamped = true;
          }
        }
      }
    }
    if (stamped) {
      lastContact.value = time;
      dents.needsUpdate = true;
    }
  }

  return { pages, dents, lastContact, addPawPrint };
}
