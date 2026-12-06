import * as T from 'three';

const { lerp, smoothstep } = T.MathUtils;
const plinthHeight = .205;
const stone = new T.Color('#c8c1b3');
const cloudyStone = new T.Color('#e1d9c8');
const plinthStone = new T.Color('#bdb7ac');
const plinthInclusions = new T.Color('#a39886');
const frost = new T.Color('#e7eef5');
const inscription = '你作為狐狸存在的話我就要作為雪貂存在';
const carvingBand = { left: -.327, right: .327, lower: .063, upper: .110 };
const inscriptionDepth = .0046;
const borderDepth = .0026;

function ellipsoid(cx, cy, cz, rx, ry, rz, angle = 0) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const minRadius = Math.min(rx, ry, rz);
  return (x, y, z) => {
    const a = x - cx, b = y - cy;
    const u = (a * c + b * s) / rx;
    const v = (b * c - a * s) / ry;
    const w = (z - cz) / rz;
    return (Math.sqrt(u * u + v * v + w * w) - 1) * minRadius;
  };
}

function join(a, b, width) {
  const h = Math.max(width - Math.abs(a - b), 0) / width;
  return Math.min(a, b) - h * h * width * .25;
}

function chiselPath(points, width, depth) {
  const segments = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    minX = Math.min(minX, x - width);
    maxX = Math.max(maxX, x + width);
    minY = Math.min(minY, y - width);
    maxY = Math.max(maxY, y + width);
    if (i === points.length - 1) break;
    const dx = points[i + 1][0] - x;
    const dy = points[i + 1][1] - y;
    segments.push({ x, y, dx, dy, inverseLength: 1 / (dx * dx + dy * dy) });
  }
  return (x, y) => {
    if (x < minX || x > maxX || y < minY || y > maxY) return 0;
    let deepest = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const px = x - s.x, py = y - s.y;
      const fraction = T.MathUtils.clamp((px * s.dx + py * s.dy) * s.inverseLength, 0, 1);
      const progress = (i + fraction) / segments.length;
      const radius = width * (.48 + .52 * Math.sin(Math.PI * progress) ** .60);
      const rx = px - fraction * s.dx, ry = py - fraction * s.dy;
      const profile = 1 - smoothstep((rx * rx + ry * ry) / (radius * radius), 0, 1);
      deepest = Math.max(deepest, profile * Math.sin(Math.PI * progress) ** .42);
    }
    return deepest * depth;
  };
}

// Each cut follows the direction the hair would lie. Broad separating
// contours remain legible at gameplay distance, short strokes at close range.
const furCuts = [
  chiselPath([[-.234,.429],[-.201,.430],[-.166,.416],[-.139,.385],[-.152,.353]], .010, .0039),
  chiselPath([[-.153,.467],[-.076,.478],[-.020,.493],[.027,.512]], .010, .0028),
  chiselPath([[-.008,.478],[.051,.497],[.118,.522],[.170,.534]], .010, .0028),
  chiselPath([[.123,.515],[.163,.532],[.206,.534],[.242,.521]], .010, .0027),
  chiselPath([[.247,.487],[.225,.456],[.208,.427],[.190,.397],[.214,.366]], .012, .0040),
  chiselPath([[.280,.434],[.257,.404],[.241,.385],[.247,.352]], .008, .0032),
  chiselPath([[-.282,.518],[-.254,.497],[-.239,.473],[-.207,.452]], .007, .0035),
  chiselPath([[-.268,.497],[-.240,.471],[-.215,.453]], .006, .0026),
  chiselPath([[-.240,.506],[-.221,.476],[-.192,.463]], .007, .0028),
  chiselPath([[.267,.339],[.300,.348],[.336,.364],[.371,.387]], .008, .0033),
  chiselPath([[.294,.324],[.339,.342],[.384,.371],[.420,.400]], .008, .0032),
  chiselPath([[.335,.374],[.377,.397],[.417,.429],[.449,.449]], .008, .0031),
  chiselPath([[.377,.371],[.419,.397],[.456,.425],[.485,.450]], .007, .0034),
];
for (let i = 0; i < 9; i++) {
  const x = -.208 + .012 * i;
  const y = .420 - .0078 * i + .010 * Math.sin(i * 1.7);
  const rise = .023 + .0070 * Math.sin(i * 1.9);
  furCuts.push(chiselPath([[x, y + rise], [x + .017, y], [x + .025, y - rise * .61]], .0078, .0040));
}
for (let i = 0; i < 10; i++) {
  const x = .072 + .014 * i;
  const y = .470 - .0090 * i + .009 * Math.sin(i * 1.9);
  const length = .033 + .009 * Math.cos(i * 2.35);
  furCuts.push(chiselPath([[x, y + .01], [x + length * .38, y - .010], [x + length, y - .031]], .0076, .0041));
}

const lips = chiselPath([[-.445, .572],[-.420, .563],[-.394, .556],[-.366, .552],[-.344, .555]], .0065, .0042);
const brow = chiselPath([[-.367,.576],[-.358,.585],[-.347,.589],[-.331,.585],[-.320,.576]], .006, .0035);
const lowerLid = chiselPath([[-.366,.576],[-.353,.569],[-.342,.569],[-.327,.572],[-.319,.576]], .0048, .0035);

function faceCuts(x, y, z) {
  const outerCheek = smoothstep(Math.abs(z), .018, .042);
  return (lips(x, y) + brow(x, y) + lowerLid(x, y)) * outerCheek;
}

function furDepth(x, y, z) {
  if (Math.abs(z) < .014 || y < .29 || y > .55) return 0;
  let depth = 0;
  for (const cut of furCuts) depth = Math.max(depth, cut(x, y));
  return depth * smoothstep(Math.abs(z), .014, .049);
}

function makeSculptureField() {
  // Volumes overlap and are blended into a single carving. The saddle in the
  // back and deep belly arch give the low mustelid profile its silhouette.
  const forms = [
    ellipsoid(.125, .435, 0, .181, .163, .120, .13),
    ellipsoid(.010, .410, 0, .187, .116, .113, .16),
    ellipsoid(-.139, .378, 0, .101, .105, .102, -.38),
    ellipsoid(-.208, .446, 0, .145, .074, .082, -.92),
    ellipsoid(-.273, .521, 0, .103, .065, .068, -.91),
    ellipsoid(-.309, .564, 0, .109, .058, .074, -.21),
    ellipsoid(-.366, .566, 0, .076, .034, .053, -.11),
    ellipsoid(-.388, .583, 0, .062, .032, .046, -.085),
    ellipsoid(-.429, .583, 0, .023, .023, .035, .02),
    ellipsoid(.251, .347, 0, .095, .065, .058, -.02),
    ellipsoid(.328, .358, 0, .103, .052, .050, .25),
    ellipsoid(.398, .397, 0, .097, .039, .037, .58),
    ellipsoid(.450, .437, 0, .062, .025, .028, .48),
  ];
  const ears = [], cuts = [];
  for (const side of [-1, 1]) {
    const z = side * .079;
    const frontOffset = side < 0 ? .055 : 0;
    const rearOffset = side < 0 ? .058 : 0;
    forms.push(
      ellipsoid(-.149 + frontOffset, .331, z, .056, .088, .049, -.29),
      ellipsoid(-.181 + frontOffset, .260, z * 1.35, .035, .057, .035, -.31),
      ellipsoid(-.209 + frontOffset, .222, z * 1.39, .053, .025, .040, -.10),
      ellipsoid(.178 - rearOffset, .343, z, .078, .094, .063, -.30),
      ellipsoid(.214 - rearOffset, .265, z * 1.27, .041, .056, .036, .27),
      ellipsoid(.188 - rearOffset, .223, z * 1.33, .054, .025, .043, .02),
    );
    ears.push(ellipsoid(-.249, .605, z * .79, .045, .022, .032, .23));
    cuts.push(ellipsoid(-.243, .611, z * 1.18, .029, .012, .013, .25));
    cuts.push(ellipsoid(-.429, .589, z * .38, .007, .004, .007, .22));
    for (const toe of [-.021, -.002, .018]) {
      cuts.push(ellipsoid(-.249 + frontOffset, .234, z * 1.39 + toe, .025, .017, .0052, .52));
      cuts.push(ellipsoid(.146 - rearOffset, .235, z * 1.33 + toe, .026, .018, .0052, .56));
    }
  }
  return (x, y, z) => {
    let d = forms[0](x, y, z);
    for (let i = 1; i < forms.length; i++) d = join(d, forms[i](x, y, z), i < 13 ? .022 : .018);
    for (const ear of ears) d = join(d, ear(x, y, z), .007);
    if (d > .006) return d;
    for (const cut of cuts) d = -join(-d, cut(x, y, z), .002);
    return d + faceCuts(x, y, z) + furDepth(x, y, z) + grain(x, y, z) * .00020;
  };
}

function grain(x, y, z) {
  const warp = 1.4 * Math.sin(77 * x - 13 * z + 34 * y);
  return .64 * Math.sin(x * 319 + y * 171 + z * 221 + warp) *
    Math.sin(x * 244 - y * 372 + z * 149 - warp) +
    .36 * Math.sin(x * 118 - y * 479 + z * 304 + warp * 2.1);
}

function stoneCell(i, j, k) {
  let n = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function stoneNoise(x, y, z, frequency) {
  x *= frequency;
  y *= frequency;
  z *= frequency;
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const u = smoothstep(x - i, 0, 1), v = smoothstep(y - j, 0, 1), w = smoothstep(z - k, 0, 1);
  const front = lerp(lerp(stoneCell(i, j, k), stoneCell(i + 1, j, k), u),
    lerp(stoneCell(i, j + 1, k), stoneCell(i + 1, j + 1, k), u), v);
  const back = lerp(lerp(stoneCell(i, j, k + 1), stoneCell(i + 1, j, k + 1), u),
    lerp(stoneCell(i, j + 1, k + 1), stoneCell(i + 1, j + 1, k + 1), u), v);
  return lerp(front, back, w);
}

function irregularity(x, y, z) {
  return .51 * Math.sin(29 * x + 11 * y + 19 * z) +
    .31 * Math.sin(51 * z - 13 * x + 37 * y) +
    .18 * Math.sin(108 * z - 87 * x + 106 * y);
}

function plinthField(x, y, z) {
  const bevel = .027;
  const noise = irregularity(x, y, z);
  const a = Math.abs(x + .012 * Math.sin(z * 13.2 + 1)) - .332;
  const b = Math.abs(y - .083) - .092;
  // Keep the original edge silhouette, then plane the working stone in the
  // middle of the broad face so inscriptions don't cross large crevices.
  const dressed = smoothstep(z, .165, .194) * (1 - smoothstep(Math.abs(x), .295, .347)) *
    smoothstep(y, .016, .052) * (1 - smoothstep(y, .131, .172));
  const c = Math.abs(z + .012 * Math.sin(x * 12 + .44) * (1 - .60 * dressed)) - .189;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) +
    Math.min(Math.max(a, b, c), 0) - bevel + noise * (.009 - .006 * dressed) +
    (.0024 - .0017 * dressed) * grain(x, y, z);
}

// Tetrahedra share interpolated vertices and gradient normals across cells.
// The gradient lets the carving stay smooth around features and ends.
const tetrahedra = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];

function meshField(field, lower, upper, step, shade, name) {
  const size = upper.map((v, i) => Math.ceil((v - lower[i]) / step) + 1);
  const [nx, ny, nz] = size;
  const zStride = nx * ny;
  const corners = [0, 1, 1 + nx, nx, zStride, zStride + 1, zStride + 1 + nx, zStride + nx];
  const volume = nx * ny * nz;
  const samples = new Float32Array(volume);
  const positions = [], normals = [], colors = [], indices = [];
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        samples[i + j * nx + k * zStride] = field(
          lower[0] + i * step, lower[1] + j * step, lower[2] + k * step,
        );
      }
    }
  }

  const cache = new Map();
  const n = new T.Vector3();
  function edgeVertex(a, b) {
    const key = Math.min(a, b) * volume + Math.max(a, b);
    if (cache.has(key)) return cache.get(key);
    const f = samples[a] / (samples[a] - samples[b]);
    const x = lower[0] + step * lerp(a % nx, b % nx, f);
    const y = lower[1] + step * lerp(Math.floor(a / nx) % ny, Math.floor(b / nx) % ny, f);
    const z = lower[2] + step * lerp(Math.floor(a / zStride), Math.floor(b / zStride), f);
    const h = step * .37;
    n.set(field(x + h, y, z) - field(x - h, y, z),
      field(x, y + h, z) - field(x, y - h, z),
      field(x, y, z + h) - field(x, y, z - h)).normalize();
    const color = shade(x, y, z, n.y);
    const index = positions.length / 3;
    positions.push(x, y + color.snowDepth, z);
    normals.push(n.x, n.y, n.z);
    colors.push(color.color.r, color.color.g, color.color.b);
    cache.set(key, index);
    return index;
  }

  const origin = new T.Vector3(), ab = new T.Vector3(), ac = new T.Vector3(), normal = new T.Vector3();
  function triangle(a, b, c) {
    origin.fromArray(positions, a * 3);
    ab.fromArray(positions, b * 3).sub(origin);
    ac.fromArray(positions, c * 3).sub(origin);
    normal.fromArray(normals, a * 3);
    if (ab.cross(ac).dot(normal) >= 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  }
  const inside = [], outside = [];
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const base = i + j * nx + k * zStride;
        const dark = samples[base] < 0;
        if (corners.every(c => (samples[base + c] < 0) === dark)) continue;
        for (const tetra of tetrahedra) {
          inside.length = 0;
          outside.length = 0;
          for (const c of tetra) {
            const v = base + corners[c];
            (samples[v] < 0 ? inside : outside).push(v);
          }
          if (inside.length === 0 || outside.length === 0) continue;
          if (inside.length === 2) {
            const a = edgeVertex(inside[0], outside[0]);
            const b = edgeVertex(inside[0], outside[1]);
            const c = edgeVertex(inside[1], outside[1]);
            const d = edgeVertex(inside[1], outside[0]);
            triangle(a, b, c);
            triangle(a, c, d);
          } else {
            const lone = inside.length === 1 ? inside : outside;
            const other = inside.length === 1 ? outside : inside;
            triangle(...other.map(v => edgeVertex(lone[0], v)));
          }
        }
      }
    }
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ roughness: .91, vertexColors: true }));
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function sculptureShade(x, y, z, up) {
  const mineral = .48 * stoneNoise(x, y * 1.4, z, 15) +
    .31 * stoneNoise(x, y, z, 34) + .21 * stoneNoise(x, y, z, 95);
  const onBack = smoothstep(x, -.20, -.10) * smoothstep(y, .49, .57);
  const onHead = (1 - smoothstep(x, -.26, -.22)) * smoothstep(y, .598, .623);
  const snowPatch = smoothstep(mineral + up * .61, .95, 1.08) *
    smoothstep(up, .49, .79) * Math.max(onBack, onHead);
  const sand = stone.clone().lerp(cloudyStone, smoothstep(mineral, .41, .63));
  const groove = furDepth(x, y, z) * 34 + faceCuts(x, y, z) * 57;
  const nose = (1 - smoothstep(x, -.444, -.423)) * smoothstep(y, .557, .577);
  const eye = (1 - smoothstep(Math.hypot((x + .345) / .018, (y - .576) / .007), .44, .98)) *
    smoothstep(Math.abs(z), .044, .06);
  const pinholes = smoothstep(stoneNoise(x, y, z, 138), .63, .83) * .10;
  const bed = .91 + .235 * mineral - groove - nose * .23 - eye * .22 - pinholes;
  sand.multiplyScalar(bed);
  const settle = smoothstep(y, plinthHeight, plinthHeight + .025);
  sand.multiplyScalar(lerp(.63, 1, settle));
  return { snowDepth: snowPatch * .004, color: sand.lerp(frost, snowPatch * .96) };
}

function plinthShade(x, y, z, up) {
  const mineral = .55 * stoneNoise(x, y, z, 13) +
    .26 * stoneNoise(x, y, z, 47) + .19 * stoneNoise(x, y, z, 92);
  const alongTop = smoothstep(y, .147, .198);
  const rim = Math.max(Math.abs(x) / .359, Math.abs(z) / .214);
  const snowPatch = alongTop * smoothstep(up, .59, .87) *
    smoothstep(rim, .80, .98) * smoothstep(mineral, .46, .67);
  const pit = smoothstep(stoneNoise(x, y, z, 161), .60, .83);
  const exposed = plinthStone.clone().lerp(plinthInclusions, .61 * smoothstep(mineral, .47, .68))
    .multiplyScalar(.87 + .25 * mineral - .09 * pit + .041 * grain(x, y, z));
  return { snowDepth: snowPatch * .0035, color: exposed.lerp(frost, snowPatch * .90) };
}

// Use the platform font only as a chisel profile. No texture or ink is
// rendered: the sample below is used to recess vertices into the stone.
function makeInscriptionProfile() {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 2304;
  const height = canvas.height = 158;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const cell = width / inscription.length;
  context.font = '600 116px "Songti TC", "Kaiti TC", "Noto Serif CJK TC", "PMingLiU", "PingFang TC", "Microsoft JhengHei", serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = 3.8;
  context.filter = 'blur(1.2px)';
  for (let i = 0; i < inscription.length; i++) {
    const x = (i + .5) * cell;
    context.strokeText(inscription[i], x, height * .5, cell * .96);
    context.fillText(inscription[i], x, height * .5, cell * .96);
  }
  const { data } = context.getImageData(0, 0, width, height);
  const value = (i, j) => data[(j * width + i) * 4 + 3] / 255;
  const box = carvingBand;
  const column = x => (x - box.left) / (box.right - box.left) * (width - 1);
  const row = y => (box.upper - y) / (box.upper - box.lower) * (height - 1);
  const sample = (x, y) => {
    const u = column(x), v = row(y);
    if (u < 0 || u >= width - 1 || v < 0 || v >= height - 1) return 0;
    const i = Math.floor(u), j = Math.floor(v);
    const coverage = lerp(lerp(value(i, j), value(i + 1, j), u - i),
      lerp(value(i, j + 1), value(i + 1, j + 1), u - i), v - j);
    return inscriptionDepth * smoothstep(coverage, .06, .93);
  };
  // The summed image answers whether a coarse triangle touches a chisel
  // stroke. Only those triangles need a high-resolution surface.
  const stride = width + 1;
  const marked = new Uint32Array(stride * (height + 1));
  for (let j = 0; j < height; j++) {
    let across = 0;
    for (let i = 0; i < width; i++) {
      across += value(i, j) >= .043 ? 1 : 0;
      marked[(j + 1) * stride + i + 1] = marked[j * stride + i + 1] + across;
    }
  }
  function touches(left, right, bottom, top) {
    const i0 = T.MathUtils.clamp(Math.floor(column(left)) - 2, 0, width);
    const i1 = T.MathUtils.clamp(Math.ceil(column(right)) + 2, 0, width);
    const j0 = T.MathUtils.clamp(Math.floor(row(top)) - 2, 0, height);
    const j1 = T.MathUtils.clamp(Math.ceil(row(bottom)) + 2, 0, height);
    return marked[j1 * stride + i1] - marked[j0 * stride + i1] -
      marked[j1 * stride + i0] + marked[j0 * stride + i0] > 0;
  }
  return { sample, touches };
}

function borderDistance(x, z) {
  const radius = .021;
  const a = Math.abs(x) - (.305 - radius);
  const b = Math.abs(z) - (.165 - radius);
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - radius;
}

const topBorderProfile = (x, z) => borderDepth *
  (1 - smoothstep(Math.abs(borderDistance(x, z)), .0005, .0032));

function engravePlinth(mesh) {
  const geometry = mesh.geometry;
  const oldIndex = geometry.index.array;
  const positions = Array.from(geometry.getAttribute('position').array);
  const normals = Array.from(geometry.getAttribute('normal').array);
  const colors = Array.from(geometry.getAttribute('color').array);
  const indices = [];
  const glyph = makeInscriptionProfile();
  const normal = new T.Vector3();
  const gradientSpacing = .00067;
  const box = carvingBand;
  let engravedVertices = 0;
  let maxGlyphDepth = 0;
  for (let i = 0; i < oldIndex.length; i += 3) {
    const a = oldIndex[i] * 3, b = oldIndex[i + 1] * 3, c = oldIndex[i + 2] * 3;
    const minX = Math.min(positions[a], positions[b], positions[c]);
    const maxX = Math.max(positions[a], positions[b], positions[c]);
    const minY = Math.min(positions[a + 1], positions[b + 1], positions[c + 1]);
    const maxY = Math.max(positions[a + 1], positions[b + 1], positions[c + 1]);
    const minZ = Math.min(positions[a + 2], positions[b + 2], positions[c + 2]);
    const maxZ = Math.max(positions[a + 2], positions[b + 2], positions[c + 2]);
    const front = minZ > .155 && minX < box.right && maxX > box.left &&
      minY < box.upper && maxY > box.lower && glyph.touches(minX, maxX, minY, maxY);
    // The top strip is refined only near the inset border.
    const border = minY > .157 && Math.abs(borderDistance((minX + maxX) * .5, (minZ + maxZ) * .5)) <
      Math.hypot((maxX - minX) * .5, (maxZ - minZ) * .5) + .004;
    if (!front && !border) {
      indices.push(oldIndex[i], oldIndex[i + 1], oldIndex[i + 2]);
      continue;
    }
    const divisions = front ? 9 : 5;
    const rows = [];
    const profile = front ? glyph.sample : topBorderProfile;
    for (let u = 0; u <= divisions; u++) {
      const row = [];
      rows.push(row);
      for (let v = 0; v <= divisions - u; v++) {
        const wA = (divisions - u - v) / divisions, wB = u / divisions, wC = v / divisions;
        const mix = (values, axis) => values[a + axis] * wA + values[b + axis] * wB + values[c + axis] * wC;
        const x = mix(positions, 0), y = mix(positions, 1), z = mix(positions, 2);
        const transverse = front ? y : z;
        const depth = profile(x, transverse);
        normal.set(mix(normals, 0), mix(normals, 1), mix(normals, 2));
        const factor = (front ? normal.z : normal.y) / (2 * gradientSpacing);
        normal.x += factor * (profile(x + gradientSpacing, transverse) - profile(x - gradientSpacing, transverse));
        const cross = factor * (profile(x, transverse + gradientSpacing) - profile(x, transverse - gradientSpacing));
        if (front) normal.y += cross;
        else normal.z += cross;
        normal.normalize();
        row.push(positions.length / 3);
        positions.push(x, y - (front ? 0 : depth), z - (front ? depth : 0));
        normals.push(normal.x, normal.y, normal.z);
        // Reduced ambient return inside the narrow cut complements its bevel.
        const occlusion = 1 - (front ? .46 : .39) * depth / (front ? inscriptionDepth : borderDepth);
        colors.push(mix(colors, 0) * occlusion, mix(colors, 1) * occlusion, mix(colors, 2) * occlusion);
        if (front && depth > 0) {
          engravedVertices++;
          maxGlyphDepth = Math.max(maxGlyphDepth, depth);
        }
      }
    }
    for (let row = 0; row < divisions; row++) {
      for (let col = 0; col < divisions - row; col++) {
        indices.push(rows[row][col], rows[row + 1][col], rows[row][col + 1]);
        if (col < divisions - row - 1) {
          indices.push(rows[row + 1][col], rows[row + 1][col + 1], rows[row][col + 1]);
        }
      }
    }
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  mesh.userData.inscription = { text: inscription, depth: maxGlyphDepth, engravedVertices };
  return mesh;
}

export function createWinterStoat() {
  const group = new T.Group();
  group.name = '砂岩雪貂石雕';
  group.add(
    meshField(makeSculptureField(), [-.480, .178, -.180], [.535, .674, .180], .0074, sculptureShade, '浅砂岩白鼬'),
    engravePlinth(meshField(plinthField, [-.39, -.05, -.25], [.39, .23, .25], .013, plinthShade, '覆雪砂岩石座')),
  );
  return group;
}
