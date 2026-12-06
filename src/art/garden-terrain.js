import * as T from 'three';
import { GardenBatch, grainMaterial, ink, lerp, randomSource, smooth } from './garden-geometry.js';
import { addGardenGrass, gardenGroundMaterial } from './garden-ground-cover.js';
import { projectPavingUV } from './garden-wet-stone.js';

const HALF_WIDTH = 70;
const HALF_DEPTH = 50;
const WATER_Y = -.4;
const POND_X = 22.5;
const POND_Z = 14;
const BRIDGE_WIDTH = 1.8;
const FOX_CLEARANCE = .29;
const FOX_NOSE = .36;
const NORTH_ARCH = { x: 9, z: -50, gap: .99 };
const CELL = 3;
const ENTRANCE = { x: 9, z: 22.8, gap: 1.0, halfWidth: 7.3 };
const ZIGZAG = [[-12, 16], [-12, 7], [-17, 7], [-17, -4], [-11, -4], [-11, -19.8]];
// The finished lower gallery rails span between the column centres. Cap the
// swept footprint at their ends so the two gallery entrances remain open.
const GALLERY_RAILS = [
  [-7.58,-21.04,25.61,-21.04,.15], [-7.58,-18.56,25.66,-18.56,.15],
  [25.76,-18.51,25.76,20.83,.15], [28.24,-20.96,28.24,20.83,.15],
  [25.55,-21.04,28.24,-21.04,.15],
  [-12.86,-15.55,-12.86,-12.30,.15], [-9.14,-15.55,-9.14,-12.30,.15],
].map(([x,z,x2,z2,radius]) => ({ x,z,x2,z2,radius }));

function onGallery(x, z) {
  return x >= -7.75 && x <= 28.5 && Math.abs(z + 19.8) < 1.46 ||
    z >= -19.8 && z <= 21 && Math.abs(x - 27) < 1.46;
}

// Geometry references: The Garden of Lingering Clouds authors, MIT.
// https://github.com/felixtrz/chinese-garden/blob/main/src/garden/layout.ts
// Shared irregular radial pond and mitered paths keep the visual border aligned with navigation.
function pondScale(angle) {
  return 1 + .045 * Math.sin(3 * angle + .7) + .023 * Math.sin(5 * angle + 1.3)
    + .013 * Math.sin(7 * angle + 2.1);
}

function shorePoint(angle, offset = 0) {
  const x = POND_X * Math.cos(angle), z = POND_Z * Math.sin(angle);
  const radial = pondScale(angle) + offset / Math.hypot(x, z);
  return [x * radial, z * radial];
}

function pondField(x, z) {
  const nx = x / POND_X, nz = z / POND_Z;
  return Math.hypot(nx, nz) / pondScale(Math.atan2(nz, nx));
}

const contourAngles = Array.from({ length: 128 }, (_, i) => i * Math.PI / 64);
for (const x of [-HALF_WIDTH, HALF_WIDTH]) for (const z of [-HALF_DEPTH, HALF_DEPTH]) {
  contourAngles.push((Math.atan2(z / POND_Z, x / POND_X) + Math.PI * 2) % (Math.PI * 2));
}
contourAngles.sort((a, b) => a - b);
const outline = contourAngles.map(angle => shorePoint(angle));

function inPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = polygon[i], [c, d] = polygon[j];
    if ((b > z) !== (d > z) && x < (c - a) * (z - b) / (d - b) + a) inside = !inside;
  }
  return inside;
}

function waterContains(x, z) {
  return Math.abs(x) < 24.5 && Math.abs(z) < 15.5 && inPolygon(x, z, outline);
}

function between(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]; }

function lineDistanceSq(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = T.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
  return (x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2;
}

// Adapted offsetPolyline from source above. A single miter joins each pair of deck edges.
function offsetPolyline(points, offset) {
  const normal = (a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    return [-dz / length, dx / length];
  };
  return points.map(([x, z], i) => {
    const first = normal(points[Math.max(0, i - 1)], points[Math.max(1, i)]);
    const second = normal(points[Math.min(i, points.length - 2)], points[Math.min(i + 1, points.length - 1)]);
    const mx = first[0] + second[0], mz = first[1] + second[1];
    const scale = offset / (mx * first[0] + mz * first[1]);
    return [x + mx * scale, z + mz * scale];
  });
}

const bridgeLeft = offsetPolyline(ZIGZAG, BRIDGE_WIDTH * .5);
const bridgeRight = offsetPolyline(ZIGZAG, -BRIDGE_WIDTH * .5);
const walkLeft = offsetPolyline(ZIGZAG, BRIDGE_WIDTH * .5 - FOX_CLEARANCE);
const walkRight = offsetPolyline(ZIGZAG, -BRIDGE_WIDTH * .5 + FOX_CLEARANCE);
const bridgeSurface = [...bridgeLeft, ...bridgeRight.toReversed()];
const bridgeWalk = [...walkLeft, ...walkRight.toReversed()];

const parkRoutes = [
  [[9, 30], [9, 22.8], [9, 18.3], [7, 16.8], [1, 16.4], [-6, 16.7], [-12, 16]],
  [[-12, 16], [-20, 15.8], [-25.7, 10.3], [-27.5, 2.1], [-25.8, -8.6], [-20, -16.1], [-14.6, -19.8], [-11, -19.8]],
  [[8, 17.1], [14.8, 16.7], [21.3, 15.6], [25.7, 12.8], [27, 8]],
  [[-11, -19.8], [-7, -19.8], [0, -19.8], [9, -19.8], [18, -19.8], [27, -19.8]],
  [[27, -19.8], [27, -11], [27, 0], [27, 9], [27, 20]],
  [[27, -11], [32, -11], [38.6, -11], [44.8, -13.8], [50, -20], [51, -29], [47, -37], [40, -41], [27, -42]],
  [[27, -19.8], [28, -26], [27, -34], [27, -42], [14, -41], [0, -41], [-15, -41], [-31, -39], [-39, -36]],
  [[-25.8, -8.6], [-32, -12], [-40, -17], [-44, -25], [-43, -31], [-39, -36]],
  [[-25.7, 10.3], [-33, 13], [-42, 12.5], [-49, 5], [-53, -6], [-52, -17], [-44, -25]],
  [[-42, 12.5], [-40, 23.5], [-33, 31.5], [-20, 35], [-8, 35], [3, 32.5], [9, 30]],
  [[9, 30], [22, 34.6], [35, 35], [47, 28], [50, 17], [47, 9], [39, 5], [30, 6], [27, 8]],
  [[9, -41], [9.16, -44], [9, -49], [9, -50.55]],
];

const paths = parkRoutes.map((route, i) => {
  const curve = new T.CatmullRomCurve3(route.map(([x, z]) => new T.Vector3(x, 0, z)), false, 'centripetal');
  return { curve, width: i < 5 ? 1.7 : 1.46, span: curve.getLength() };
});
const cells = new Map();
for (const path of paths) {
  const count = Math.ceil(path.span / 1.1);
  const points = path.curve.getSpacedPoints(count).map(v => [v.x, v.z]);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const pad = path.width * .5 + .7;
    const ux = Math.floor((Math.min(a[0], b[0]) - pad) / CELL), vx = Math.floor((Math.max(a[0], b[0]) + pad) / CELL);
    const uz = Math.floor((Math.min(a[1], b[1]) - pad) / CELL), vz = Math.floor((Math.max(a[1], b[1]) + pad) / CELL);
    for (let x = ux; x <= vx; x++) for (let z = uz; z <= vz; z++) {
      const key = `${x},${z}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ a, b, half: path.width * .5 });
    }
  }
}

function pathEdge(x, z) {
  const nearby = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
  let edge = Infinity;
  if (nearby) for (const { a, b, half } of nearby) edge = Math.min(edge, Math.sqrt(lineDistanceSq(x, z, a, b)) - half);
  return edge;
}

const nearPavilion = (x, z) => Math.abs(x + 11) < 3.1 && z < -11.2 && z > -16.8;

function landHeight(x, z) {
  const field = pondField(x, z);
  const rough = -.115 + .048 * Math.sin(x * 1.51 + z * 1.38)
    + .047 * Math.sin(x * .55 - z * 1.17) + .039 * Math.cos(x * 1.6 + z * 2.1);
  const roll = smooth(1.16, 1.7, field) * (.18 + .24 * Math.sin(.19 * x - .26 * z) * Math.sin(z * .19));
  if (field <= 1) return lerp(-1.55 + .09 * Math.sin(.49 * x + .52 * z), WATER_Y - .026, smooth(.63, 1, field));
  const shore = lerp(WATER_Y - .027, rough + roll, smooth(1, 1.07, field));
  const edge = pathEdge(x, z);
  return lerp(-.015, shore, smooth(-.03, .44, edge));
}

function ground(x, z) {
  if (inPolygon(x, z, bridgeSurface) || nearPavilion(x, z) || onGallery(x, z)) return 0;
  if (pondField(x, z) > 1.014 && pathEdge(x, z) <= -.01) return 0;
  return landHeight(x, z);
}

function addLand(scene, material) {
  const batch = new GardenBatch();
  const bands = [.002, .14, .35, .55, .67, .75, .81, .86, .9, .93, .956, .977, .991, 1];
  const outside = [.002, .006, .011, .017, .023, .032, .046, .067, .091, .125, .16, .2,
    .25, .30, .36, .42, .48, .54, .60, .67, .74, .81, .88, .94, 1];
  const n = outline.length;
  const positions = [];
  for (const ring of bands) positions.push(outline.map(([x, z]) => [x * ring, z * ring]));
  for (const t of outside) positions.push(outline.map(([x, z]) => {
    const border = Math.min(HALF_WIDTH / Math.abs(x), HALF_DEPTH / Math.abs(z));
    const q = lerp(1, border, t);
    return [x * q, z * q];
  }));
  for (const ring of positions) for (const [x, z] of ring) batch.point([x, landHeight(x, z), z], '#ffffff');
  for (let row = 1; row < positions.length; row++) for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const a = (row - 1) * n + i, b = (row - 1) * n + next, c = row * n + i, d = row * n + next;
    batch.indices.push(a, b, d, a, d, c);
  }
  // Fill the tiny inner-ring aperture. The terrain remains below the reflecting plane.
  const center = batch.point([0, landHeight(0, 0), 0], '#ffffff');
  for (let i = 0; i < n; i++) batch.indices.push(center, (i + 1) % n, i);
  return projectPavingUV(batch.mesh(scene, '园林地表与池底', material, false, true));
}

const STONE = ['#a3a18f', '#a9a899', '#8d9086', '#98998a', '#b9b5a3', '#9fa18f', '#99988d'];

function stonePolygon(batch, corners, stone, y, bevel = .058, thickness = .026) {
  const center = corners.reduce((p, q) => [p[0] + q[0] / 4, p[1] + q[1] / 4], [0, 0]);
  const ring = corners.flatMap((corner, i) => [corners[(i + 3) % 4], corners[(i + 1) % 4]]
    .map(neighbor => between(between(corner, neighbor, bevel), center, .017)));
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const p = [a[0], y, a[1]], q = [b[0], y, b[1]];
    batch.tri([center[0], y, center[1]], q, p, ink(stone, 1.03), stone, stone);
    batch.quad(p, q, [q[0], y - thickness, q[2]], [p[0], y - thickness, p[2]], ink(stone, .68));
  }
}

function addPaths(scene, surfaces) {
  const main = new GardenBatch(), small = new GardenBatch(), rand = randomSource(782113);
  for (const [index, { curve, width, span }] of paths.entries()) {
    const batch = index < 5 || index === paths.length - 1 ? main : small;
    const rows = Math.ceil(span / .68);
    const joints = Array.from({ length: rows + 1 }, () => (rand() - .5) * .38);
    const sample = (row, lateral) => {
      const t = row / rows;
      const point = curve.getPointAt(t), tangent = curve.getTangentAt(t);
      return [point.x - tangent.z * lateral, point.z + tangent.x * lateral];
    };
    for (let i = 0; i < rows; i++) {
      const a = [sample(i, -width / 2), sample(i, joints[i]), sample(i, width / 2)];
      const b = [sample(i + 1, -width / 2), sample(i + 1, joints[i + 1]), sample(i + 1, width / 2)];
      if (waterContains(...sample(i, 0)) || waterContains(...sample(i + 1, 0))) continue;
      for (let lane = 0; lane < 2; lane++) {
        const tile = [a[lane], b[lane], b[lane + 1], a[lane + 1]];
        const center = between(a[lane], b[lane + 1], .5);
        if (inPolygon(...center, bridgeSurface) || nearPavilion(...center) || onGallery(...center)) continue;
        const stone = surfaces ? ink('#e3e3e3', .94 + rand() * .10)
          : ink(STONE[Math.floor(rand() * STONE.length)], .91 + rand() * .1);
        stonePolygon(batch, tile, stone, .003 + rand() * .003, .022 + rand() * .041);
      }
    }
  }
  projectPavingUV(main.mesh(scene, '青灰石板游径', surfaces?.main ?? grainMaterial('stone'), false, true), .49);
  projectPavingUV(small.mesh(scene, '青苔卵石小径', surfaces?.small ?? grainMaterial('stone'), false, true), .46);
}

function addShorePaving(scene, material) {
  if (!material) return;
  const shore = new GardenBatch();
  for (const [from,to] of [[.06,.49],[1.18,1.74],[2.53,3.30],[4.75,5.20],[5.72,6.09]]) {
    for (let theta=from; theta<to; theta+=.032) {
      const end = Math.min(to, theta + .031);
      const corners = [shorePoint(theta,.09),shorePoint(end,.09),shorePoint(end,.49),shorePoint(theta,.49)];
      if (corners.some(point => inPolygon(...point, bridgeSurface) || nearPavilion(...point))) continue;
      stonePolygon(shore,corners,ink('#d8dbd7'),-.295,.07,.078);
    }
  }
  projectPavingUV(shore.mesh(scene,'水边旧石收口',material,false,true),.65);
}


// Adapted buildZigzag from the MIT source. Constant elevation, wider corner stones,
// individual dressed slabs, support at every bend/midpoint and low open mitered rails.
// https://github.com/felixtrz/chinese-garden/blob/main/src/garden/bridges.ts
function addBridge(scene, cameraObstacles, surfaces) {
  const deck = new GardenBatch(), edges = new GardenBatch(), rails = new GardenBatch(), piers = new GardenBatch();
  const rand = randomSource(192133);
  const guardStone = ink('#74786e'), trim = ink('#989b8d');
  const atY = ([x, z], y) => [x, y, z];
  function pier(point, corner) {
    const [x, z] = point;
    const top = -.17, bottom = Math.min(landHeight(x, z), -.62) - .09;
    const radius = corner ? .34 : .27;
    const ring = Array.from({ length: 8 }, (_, i) => {
      const theta = (i + .5) * Math.PI * .25;
      return [Math.cos(theta) * radius, Math.sin(theta) * radius];
    });
    for (let i = 0; i < 8; i++) {
      const a = ring[i], b = ring[(i + 1) % 8];
      const paint = ink('#797b6d', .88 + .19 * rand());
      piers.quad([x + a[0], top, z + a[1]], [x + b[0], top, z + b[1]],
        [x + b[0] * 1.19, bottom, z + b[1] * 1.19], [x + a[0] * 1.19, bottom, z + a[1] * 1.19], paint);
    }
    piers.box(x, -.175, z, radius * 2.25, .124, radius * 2.25, trim);
  }
  const guardLeft = offsetPolyline(ZIGZAG, .83), guardRight = offsetPolyline(ZIGZAG, -.83);
  for (let i = 1; i < ZIGZAG.length; i++) {
    const start = ZIGZAG[i - 1], end = ZIGZAG[i];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const stop = i === ZIGZAG.length - 1 ? Math.min(1, (11.47 + start[1]) / length) : 1;
    const slabCount = Math.ceil(length * stop / .74);
    const a = bridgeLeft[i - 1], b = bridgeLeft[i], c = bridgeRight[i], d = bridgeRight[i - 1];
    for (let j = 0; j < slabCount; j++) {
      const t = stop * j / slabCount, u = stop * (j + 1) / slabCount;
      const corners = [between(a, b, t), between(a, b, u), between(d, c, u), between(d, c, t)];
      const paint = surfaces ? ink('#e4e7e9', .91 + rand() * .15) : ink(STONE[Math.floor(rand() * STONE.length)], .94 + rand() * .13);
      stonePolygon(deck, corners, paint, 0, .025, .055);
    }
    const tipLeft = between(a,b,stop), tipRight = between(d,c,stop);
    edges.quad(atY(a, -.024), atY(tipLeft, -.024), atY(tipRight, -.024), atY(d, -.024), guardStone);
    for (const [p, q] of [[a, tipLeft], [tipRight, d]]) {
      edges.quad(atY(p, -.038), atY(q, -.038), atY(q, -.195), atY(p, -.195), trim);
      edges.beam(atY(p, -.066), atY(q, -.066), .035, .045, guardStone);
    }
    if (waterContains(...between(start, end, .5))) pier(between(start, end, .5), false);
    if (i < ZIGZAG.length - 1) pier(end, true);
    for (const rim of [guardLeft, guardRight]) {
      const p = rim[i - 1], q = rim[i];
      const first = i === 1 ? .13 : 0;
      const last = i === ZIGZAG.length - 1 ? .49 : 1;
      const railStart = between(p, q, first), railEnd = between(p, q, last);
      rails.beam(atY(railStart, .44), atY(railEnd, .44), .115, .075, trim);
      rails.beam(atY(railStart, .195), atY(railEnd, .195), .062, .042, guardStone);
      const n = Math.max(1, Math.ceil(length * (last - first) / 1.33));
      for (let j = 0; j <= n; j++) {
        if (j === 0 && first === 0) continue;
        const [x, z] = between(railStart, railEnd, j / n);
        rails.box(x, .224, z, .146, .448, .146, guardStone);
        rails.box(x, .473, z, .188, .045, .188, trim);
        rails.box(x, .035, z, .177, .07, .177, trim);
      }
    }
  }
  const texture = grainMaterial('stone');
  projectPavingUV(deck.mesh(scene, '九曲桥 · 同高石板', surfaces?.bridge ?? texture, false, true), .45);
  edges.mesh(scene, '九曲桥 · 石梁', texture);
  piers.mesh(scene, '九曲桥 · 转角和段中石墩', texture);
  cameraObstacles.push(rails.mesh(scene, '九曲桥 · 灰石矮栏', texture));
}

function blockedBySolids(x, z, clearance, obstacles) {
  return obstacles.some(solid => {
    const pad = solid.radius + clearance;
    if (solid.x2 !== undefined) {
      if (x < Math.min(solid.x, solid.x2)-pad || x > Math.max(solid.x,solid.x2)+pad ||
          z < Math.min(solid.z, solid.z2)-pad || z > Math.max(solid.z,solid.z2)+pad) return false;
      return lineDistanceSq(x,z,[solid.x,solid.z],[solid.x2,solid.z2]) < pad * pad;
    }
    return Math.abs(x-solid.x)<pad && Math.abs(z-solid.z)<pad && (x-solid.x)**2+(z-solid.z)**2 < pad*pad;
  });
}

function canOccupy(x, z, obstacles, vx, vz) {
  if (z < NORTH_ARCH.z + .42 && Math.abs(x - NORTH_ARCH.x) > NORTH_ARCH.gap) return false;
  if (Math.abs(z - ENTRANCE.z) < .37 && Math.abs(x - ENTRANCE.x) < ENTRANCE.halfWidth &&
    Math.abs(x - ENTRANCE.x) > ENTRANCE.gap) return false;
  if (pondField(x, z) < 1.054 && !inPolygon(x, z, bridgeWalk) &&
      !(nearPavilion(x, z) && Math.abs(x + 11) < 1.42)) return false;
  if (blockedBySolids(x,z,FOX_CLEARANCE,GALLERY_RAILS) || blockedBySolids(x,z,FOX_CLEARANCE,obstacles)) return false;
  const noseX = x + vx * FOX_NOSE, noseZ = z + vz * FOX_NOSE;
  return !blockedBySolids(noseX,noseZ,.11,GALLERY_RAILS) && !blockedBySolids(noseX,noseZ,.11,obstacles);
}

export function createGardenTerrain(scene, {
  cameraObstacles = [], obstacles = [], surfaces, camera, lowDetail = false, reducedMotion = false,
} = {}) {
  const extent = { halfWidth: HALF_WIDTH, halfDepth: HALF_DEPTH };
  const pond = { outline, contains: waterContains, waterY: WATER_Y, shorePoint, field: pondField };
  const land = addLand(scene, gardenGroundMaterial({ ...extent, field: pondField, pathEdge, lowDetail }));
  const cover = addGardenGrass(scene, land, {
    ...extent, camera, lowDetail, reducedMotion, pond, pathEdge, paths,
    groundBlocked: (x,z) => onGallery(x,z) || nearPavilion(x,z) || inPolygon(x,z,bridgeSurface) ||
      Math.abs(z - ENTRANCE.z) < .43 && Math.abs(x - ENTRANCE.x) < ENTRANCE.halfWidth ||
      z < NORTH_ARCH.z + .55,
  });
  addPaths(scene,surfaces);
  addShorePaving(scene,surfaces?.shore);
  addBridge(scene, cameraObstacles,surfaces);
  return {
    ground,
    pathClearance: pathEdge,
    pond,
    update: cover.update,
    bridge: ZIGZAG,
    route: [[9, 24.2], [9, 18.7], [18, 16.7], [26, 12.5], [27, 3], [27, -11], [27, -19.8],
      [8, -19.8], [-11, -19.8], [-22, -14], [-26, -4], [-26, 11.3], [-19, 15.9], ...ZIGZAG],
    constrain(position, previous) {
      const x = T.MathUtils.clamp(position.x, -HALF_WIDTH + .4, HALF_WIDTH - .4);
      const throughArch = Math.abs(position.x - NORTH_ARCH.x) <= NORTH_ARCH.gap &&
        Math.abs(previous.x - NORTH_ARCH.x) <= NORTH_ARCH.gap;
      const z = T.MathUtils.clamp(position.z, throughArch ? -50.62 : -HALF_DEPTH + .4, HALF_DEPTH - .4);
      let px = previous.x, pz = previous.z;
      const moveX = x - px, moveZ = z - pz;
      const length = Math.hypot(moveX, moveZ);
      const count = Math.max(1, Math.ceil(length / .077));
      const vx = length > .001 ? moveX / length : 0, vz = length > .001 ? moveZ / length : 0;
      for (let i = 0; i < count; i++) {
        const tx = px + moveX / count, tz = pz + moveZ / count;
        if (canOccupy(tx, tz, obstacles, vx,vz)) { px = tx; pz = tz; }
        else if (canOccupy(tx, pz, obstacles, vx,0)) px = tx;
        else if (canOccupy(px, tz, obstacles, 0,vz)) pz = tz;
      }
      position.x = px;
      position.z = pz;
    },
  };
}
