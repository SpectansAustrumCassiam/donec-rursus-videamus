import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DOOR_FACE = 0.04;

// The drawing uses a common grid for profiles and gouges, then fits the free board area.
function doorCoordinates([x, y]) {
  return [.124 + (x - 459) * .00222, .30 + (1550 - y) * .00293];
}

function profilePath(Path, start, curves) {
  const path = new Path();
  path.moveTo(...doorCoordinates(start));
  for (const [x1, y1, x2, y2, x3, y3] of curves) {
    path.bezierCurveTo(...doorCoordinates([x1, y1]), ...doorCoordinates([x2, y2]), ...doorCoordinates([x3, y3]));
  }
  return path;
}

function outline(start, curves, depth, rounding) {
  const shape = profilePath(THREE.Shape, start, curves);
  shape.closePath();
  const points = shape.getPoints(8);
  return { points, depth, rounding, bounds: new THREE.Box2().setFromPoints(points) };
}

// Overlapping profiles round the major volumes left proud of the door face.
const FOX_VOLUMES = [
  outline([475, 1469], [
    [456, 1437, 459, 1403, 470, 1368],
    [481, 1330, 509, 1304, 535, 1277],
    [556, 1255, 565, 1232, 565, 1204],
    [563, 1158, 565, 1130, 598, 1128],
    [637, 1125, 655, 1146, 656, 1184],
    [656, 1220, 677, 1244, 687, 1284],
    [699, 1316, 675, 1337, 661, 1360],
    [648, 1394, 613, 1391, 605, 1428],
    [598, 1450, 594, 1474, 563, 1491],
    [537, 1508, 498, 1500, 475, 1469],
  ], .064, .15),
  outline([567, 1141], [
    [573, 1127, 576, 1104, 577, 1087],
    [578, 1078, 582, 1073, 589, 1071],
    [596, 1074, 598, 1087, 610, 1098],
    [625, 1113, 608, 1138, 594, 1145],
    [583, 1152, 573, 1147, 567, 1141],
  ], .036, .029),
  outline([579, 1152], [
    [575, 1139, 579, 1118, 592, 1108],
    [607, 1094, 626, 1089, 639, 1094],
    [647, 1095, 662, 1088, 672, 1080],
    [677, 1077, 677, 1071, 683, 1070],
    [692, 1069, 693, 1082, 688, 1094],
    [683, 1109, 673, 1122, 655, 1132],
    [647, 1141, 644, 1156, 635, 1167],
    [625, 1186, 610, 1188, 596, 1180],
    [584, 1174, 579, 1164, 579, 1152],
  ], .072, .073),
  outline([584, 1160], [
    [570, 1163, 560, 1152, 552, 1140],
    [543, 1129, 538, 1117, 537, 1106],
    [537, 1101, 540, 1103, 546, 1105],
    [561, 1108, 570, 1113, 581, 1123],
    [596, 1134, 599, 1153, 584, 1160],
  ], .061, .036),
  outline([508, 1453], [
    [498, 1418, 512, 1390, 534, 1380],
    [555, 1367, 576, 1376, 586, 1393],
    [599, 1413, 588, 1451, 578, 1467],
    [585, 1471, 606, 1469, 615, 1478],
    [624, 1488, 610, 1493, 588, 1494],
    [562, 1497, 545, 1500, 531, 1495],
    [515, 1488, 512, 1474, 508, 1453],
  ], .078, .084),
  outline([590, 1339], [
    [592, 1309, 609, 1287, 630, 1291],
    [653, 1293, 652, 1314, 638, 1342],
    [621, 1375, 625, 1410, 631, 1443],
    [635, 1463, 643, 1481, 654, 1482],
    [663, 1484, 672, 1490, 669, 1496],
    [667, 1502, 647, 1503, 636, 1497],
    [617, 1490, 612, 1468, 606, 1449],
    [596, 1416, 581, 1372, 590, 1339],
  ], .041, .041),
  outline([601, 1319], [
    [598, 1289, 606, 1258, 630, 1249],
    [655, 1239, 678, 1255, 688, 1281],
    [701, 1317, 674, 1345, 662, 1365],
    [649, 1392, 650, 1420, 653, 1449],
    [655, 1469, 659, 1483, 671, 1486],
    [685, 1489, 694, 1497, 688, 1502],
    [683, 1509, 664, 1508, 651, 1503],
    [633, 1496, 628, 1477, 622, 1452],
    [614, 1422, 607, 1393, 610, 1371],
    [611, 1354, 604, 1343, 601, 1319],
  ], .069, .083),
  outline([476, 1459], [
    [472, 1457, 467, 1469, 466, 1480],
    [463, 1504, 478, 1522, 502, 1538],
    [531, 1556, 570, 1552, 602, 1546],
    [622, 1541, 643, 1534, 660, 1535],
    [680, 1536, 693, 1546, 710, 1538],
    [717, 1535, 715, 1531, 707, 1530],
    [691, 1528, 679, 1517, 665, 1507],
    [650, 1496, 623, 1484, 601, 1482],
    [577, 1477, 555, 1484, 535, 1488],
    [508, 1495, 490, 1487, 481, 1468],
    [479, 1464, 478, 1460, 476, 1459],
  ], .072, .063),
];

function incision(start, curve, width, depth, shade) {
  const path = profilePath(THREE.Path, start, [curve]);
  const points = path.getPoints(14);
  const bounds = new THREE.Box2().setFromPoints(points).expandByScalar(width * 3);
  return { points, width, depth, shade, bounds };
}

const FOX_CUTS = [
  incision([546, 1110], [563, 1115, 575, 1128, 580, 1146], .0075, .014, .34),
  incision([586, 1077], [588, 1085, 590, 1093, 590, 1102], .0055, .008, .20),
  incision([625, 1104], [633, 1100, 636, 1106, 636, 1111], .005, .010, .45),
  incision([649, 1126], [664, 1116, 676, 1101, 681, 1090], .005, .010, .28),
  incision([683, 1077], [684, 1075, 687, 1075, 688, 1079], .005, .009, .35),
  incision([588, 1168], [595, 1178, 605, 1182, 621, 1177], .006, .010, .18),
  incision([596, 1193], [594, 1226, 603, 1244, 622, 1266], .007, .009, .11),
  incision([611, 1197], [620, 1230, 653, 1252, 664, 1283], .007, .009, .12),
  incision([634, 1187], [637, 1216, 664, 1252, 674, 1275], .0055, .007, .1),
  incision([597, 1310], [607, 1324, 606, 1341, 594, 1362], .008, .010, .19),
  incision([526, 1385], [550, 1367, 579, 1375, 589, 1405], .006, .008, .22),
  incision([587, 1424], [587, 1450, 575, 1479, 557, 1485], .005, .007, .19),
  incision([613, 1376], [618, 1418, 622, 1465, 636, 1483], .007, .012, .23),
  incision([666, 1490], [674, 1492, 675, 1498, 675, 1501], .004, .005, .22),
  incision([674, 1490], [681, 1492, 681, 1497, 680, 1502], .0038, .005, .20),
  incision([476, 1481], [484, 1517, 532, 1528, 581, 1518], .007, .010, .15),
  incision([493, 1498], [519, 1522, 571, 1504, 606, 1507], .0045, .006, .12),
  incision([589, 1523], [623, 1518, 673, 1524, 697, 1534], .005, .006, .12),
];

function segmentDistanceSquared(x, y, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const along = lengthSquared > 0
    ? THREE.MathUtils.clamp(((x - a.x) * dx + (y - a.y) * dy) / lengthSquared, 0, 1)
    : 0;
  return (x - a.x - along * dx) ** 2 + (y - a.y - along * dy) ** 2;
}

function volumeHeight(x, y, point, volume) {
  if (!volume.bounds.containsPoint(point)) return 0;
  let inside = false;
  let distanceSquared = Infinity;
  const { points } = volume;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) {
      inside = !inside;
    }
    distanceSquared = Math.min(distanceSquared, segmentDistanceSquared(x, y, a, b));
  }
  if (!inside) return 0;
  const rim = 1 - Math.min(1, Math.sqrt(distanceSquared) / volume.rounding);
  return volume.depth * Math.sqrt(1 - rim * rim);
}

function cutStrength(x, y, point, cut) {
  if (!cut.bounds.containsPoint(point)) return 0;
  let distanceSquared = Infinity;
  for (let i = 1; i < cut.points.length; i++) {
    distanceSquared = Math.min(distanceSquared, segmentDistanceSquared(x, y, cut.points[i - 1], cut.points[i]));
  }
  return Math.exp(-distanceSquared / (cut.width * cut.width));
}

function foxGeometry() {
  const columns = 144;
  const rows = 380;
  const points = (columns + 1) * (rows + 1);
  const positions = new Float32Array(points * 3);
  const colors = new Float32Array(points * 3);
  const uvs = new Float32Array(points * 2);
  const triangles = [];
  const point = new THREE.Vector2();
  for (let row = 0; row <= rows; row++) {
    const y = .285 + 1.47 * row / rows;
    for (let column = 0; column <= columns; column++) {
      const x = .110 + .593 * column / columns;
      point.set(x, y);
      let height = 0;
      for (const volume of FOX_VOLUMES) {
        const layer = volumeHeight(x, y, point, volume);
        const overlap = Math.max(0, .018 - Math.abs(height - layer)) / .018;
        height = Math.max(height, layer) + .0045 * overlap * overlap * Math.min(1, height / .018, layer / .018);
      }
      let shade = 1;
      if (height > 0) {
        for (const cut of FOX_CUTS) {
          const strength = cutStrength(x, y, point, cut);
          height -= cut.depth * strength;
          shade -= cut.shade * strength;
        }
        const eye = Math.exp(-((x - .506) ** 2 / .0065 ** 2 + (y - 1.601) ** 2 / .0048 ** 2));
        height -= .013 * eye;
        shade -= .23 * eye;
      }
      const grain = Math.sin(x * 1080 + Math.sin(y * 5.9 + x * 38) * .8);
      const grainBands = Math.sin(x * 229 + Math.sin(y * 10 - x * 11) * .63);
      shade *= .96 + .016 * grain + .024 * grainBands;
      const vertex = row * (columns + 1) + column;
      positions.set([x, y, DOOR_FACE - .0008 + Math.max(0, height)], vertex * 3);
      colors.set([shade, shade * .98, shade * .95], vertex * 3);
      uvs.set([x / .9, y / 2.2], vertex * 2);
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column;
      const b = a + columns + 1;
      if ([a, a + 1, b, b + 1].some((index) => positions[index * 3 + 2] > DOOR_FACE)) {
        triangles.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(triangles);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

// Shallow ruyi clouds sit at the edge of the visible wood around the fox.
const CLOUDS = [
  [.207, 1.689, .77, false], [.202, 1.347, .85, true], [.177, 1.046, .64, false],
  [.640, 1.839, .65, false], [.638, 1.326, .83, false], [.648, .960, .60, true],
  [.651, .585, .68, false], [.248, .226, .61, false],
];

function cloudGeometry() {
  const clouds = CLOUDS.flatMap(([x, y, scale, mirrored]) => {
    const direction = mirrored ? -1 : 1;
    const silhouette = [
      [-.078, -.015], [-.061, -.005], [-.049, .012], [-.033, .005], [-.008, -.025],
      [.029, -.022], [.043, -.006], [.04, .026], [.007, .038], [-.014, .022],
      [-.001, .006], [.015, .009],
    ];
    const flourish = [[-.069, -.035], [-.024, -.038], [.014, -.045], [.051, -.031], [.066, -.016]];
    return [silhouette, flourish].map((outline, index) => {
      const path = new THREE.CatmullRomCurve3(outline.map(([px, py], step) => new THREE.Vector3(
        x + direction * px * scale,
        y + py * scale,
        DOOR_FACE - .002 + Math.sin(Math.PI * step / (outline.length - 1)) * .004,
      )));
      const geometry = new THREE.TubeGeometry(path, 30, scale * (index === 0 ? .012 : .0065), 7, false);
      const p = geometry.getAttribute('position');
      const uv = geometry.getAttribute('uv');
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / .9, p.getY(i) / 2.2);
      return geometry;
    });
  });
  const combined = mergeGeometries(clouds);
  clouds.forEach((geometry) => geometry.dispose());
  return combined;
}

export function addSongDoorRelief(leaf, { wood, relief } = {}) {
  const carving = new THREE.Group();
  carving.name = 'Carved fox and ruyi clouds';
  const foxMaterial = (relief ?? wood)?.clone() ?? new THREE.MeshStandardMaterial({ color: 0xd7ab80, roughness: .88 });
  foxMaterial.vertexColors = true;
  const fox = new THREE.Mesh(foxGeometry(), foxMaterial);
  fox.name = 'Seated fox bas-relief';
  fox.receiveShadow = true;
  const scrollMaterial = (wood ?? relief)?.clone() ?? new THREE.MeshStandardMaterial({ color: 0xd5a57b, roughness: .88 });
  scrollMaterial.color.multiplyScalar(.93);
  const clouds = new THREE.Mesh(cloudGeometry(), scrollMaterial);
  clouds.name = 'Shallow cloud-scroll carving';
  clouds.receiveShadow = true;
  carving.add(fox, clouds);
  leaf.add(carving);
  return carving;
}
