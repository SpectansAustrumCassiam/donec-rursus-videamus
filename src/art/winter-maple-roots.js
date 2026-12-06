import * as T from 'three';

const up = new T.Vector3(0, 1, 0);
const crossSection = 12;
const snowSection = 7;
const tau = Math.PI * 2;
const { lerp, smoothstep } = T.MathUtils;

// Lay each root against the actual snow surface. The center descends below
// the surface at its tip, so it terminates in snow instead of ending in mid-air.
function makeRun(origin, ground, isOnGround, start, heading, length, startRadius, phase, branches) {
  const points = [start.clone()];
  const radiusAt = t => startRadius * (1 - t) ** .73 + .011;
  for (let i = 1; i <= 7; i++) {
    const t = i / 7;
    const spread = length * t;
    const direction = heading + .13 * Math.sin(t * 5.0 + phase) + .10 * Math.sin(t * 7.8 - phase);
    const x = start.x + Math.cos(direction) * spread;
    const z = start.z + Math.sin(direction) * spread;
    const dx = origin.x + x, dz = origin.z + z;
    if (!isOnGround(dx, dz)) break;
    const floor = ground(dx, dz) - origin.y;
    const dive = smoothstep(t, .58, 1);
    const above = startRadius * (1.22 * (1 - t) ** 3 + .24 * Math.sin(t * 9.2 + phase))
      - dive * radiusAt(t) * 1.95;
    const y = lerp(start.y, floor + above, smoothstep(t, 0, .48));
    points.push(new T.Vector3(x, y, z));
  }
  if (points.length < 3) return null;
  // Final points also bury correctly when a path gets shortened by the cliff.
  const tip = points.at(-1);
  tip.y = ground(origin.x + tip.x, origin.z + tip.z) - origin.y - .045;
  const part = { curve: new T.CatmullRomCurve3(points), radiusAt, phase };
  branches.push(part);
  return part;
}

function rawGeometry() {
  return { positions: [], colors: [], uv: [], indices: [] };
}

function storeVertex(out, p, color, u, v) {
  out.positions.push(p.x, p.y, p.z);
  out.colors.push(...color);
  out.uv.push(u, v);
}

function appendRing(out, first, count, i) {
  if (i === 0) return;
  const a = first + (i - 1) * count, b = a + count;
  for (let j = 0; j < count - 1; j++) {
    out.indices.push(a + j, a + j + 1, b + j, a + j + 1, b + j + 1, b + j);
  }
}

function emitRoot(run, ground, origin, wood, snow) {
  const { curve, radiusAt, phase } = run;
  const length = curve.getLength();
  const sections = Math.max(14, Math.ceil(length * 14));
  const woodOffset = wood.positions.length / 3, snowOffset = snow.positions.length / 3;
  const p = new T.Vector3(), axis = new T.Vector3(), sliceUp = new T.Vector3(), side = new T.Vector3();
  const shape = new T.Vector3(), sample = new T.Vector3();
  function sectionRadius(angle, t) {
    return radiusAt(t) * (1 + .13 * Math.sin(angle * 3 + phase + t * 1.4)
      + .09 * Math.cos(angle * 5 + t * 7 + phase) + .046 * Math.sin(t * 39 + angle * 5));
  }
  for (let i = 0; i <= sections; i++) {
    const t = i / sections;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, axis).normalize();
    side.crossVectors(axis, up).normalize();
    sliceUp.crossVectors(side, axis).normalize();
    if (sliceUp.y < 0) sliceUp.negate();
    const floor = ground(origin.x + p.x, origin.z + p.z) - origin.y;
    for (let j = 0; j <= crossSection; j++) {
      const u = j / crossSection, angle = u * tau;
      sample.copy(p).addScaledVector(sliceUp, Math.cos(angle) * sectionRadius(angle, t) * .83)
        .addScaledVector(side, Math.sin(angle) * sectionRadius(angle, t));
      // Narrow occlusion band where the ground hides the lower part of a root.
      const contact = lerp(.43, .99, smoothstep(sample.y - floor, -.025, .14));
      const grain = .90 + .10 * Math.cos(angle * 5 + phase + t * 13);
      storeVertex(wood, sample, [contact * grain, contact * grain, contact * grain], u, t * length);
    }
    appendRing(wood, woodOffset, crossSection + 1, i);

    // A thin ridge of snow follows the top cross-section. It merges back into
    // the wood mesh down each flank and at the end instead of following the UVs.
    const width = (.55 + .28 * Math.sin(t * 13.1 + phase) + .12 * Math.sin(t * 27.2 + phase)) *
      smoothstep(t, .08, .29) * (1 - smoothstep(t, .90, 1));
    const depth = .048 * smoothstep(t, .05, .20) * (1 - smoothstep(t, .85, 1));
    for (let j = 0; j <= snowSection; j++) {
      const u = j / snowSection;
      const angle = (u * 2 - 1) * width + .11 * Math.sin(t * 10 + phase);
      const r = sectionRadius(angle, t);
      shape.copy(p).addScaledVector(sliceUp, Math.cos(angle) * r * .83 + depth * Math.sin(u * Math.PI))
        .addScaledVector(side, Math.sin(angle) * r);
      const tone = .84 + .12 * Math.sin(u * Math.PI) + .03 * Math.cos(phase + t * 35);
      storeVertex(snow, shape, [tone * .96, tone * .98, tone], u, t * length);
    }
    appendRing(snow, snowOffset, snowSection + 1, i);
  }
}

function meshFrom(out, material, name) {
  const geom = new T.BufferGeometry();
  geom.setAttribute('position', new T.Float32BufferAttribute(out.positions, 3));
  geom.setAttribute('uv', new T.Float32BufferAttribute(out.uv, 2));
  geom.setAttribute('color', new T.Float32BufferAttribute(out.colors, 3));
  geom.setIndex(out.indices);
  geom.computeVertexNormals();
  const mesh = new T.Mesh(geom, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function makeWinterMapleRoots(origin, ground, isOnGround, bark) {
  const branches = [];
  const directions = [2.70, 1.65, .79, -.12, -.78, -1.86, -2.79];
  const lengths = [2.79, 2.92, 2.24, 2.55, 1.69, 1.74, 2.28];
  const widths = [.34, .31, .23, .28, .20, .24, .26];
  for (let i = 0; i < directions.length; i++) {
    const angle = directions[i];
    const base = new T.Vector3(Math.cos(angle)*.18, .43 + .08 * Math.sin(i*2.22), Math.sin(angle)*.18);
    const run = makeRun(origin, ground, isOnGround, base, angle, lengths[i], widths[i], i * 1.72, branches);
    if (!run) continue;
    const fork = run.curve.getPointAt(.39 + .082 * (i % 3), new T.Vector3());
    const secondaryHeading = angle + (i % 2 ? .63 : -.62);
    makeRun(origin, ground, isOnGround, fork, secondaryHeading, lengths[i] * .50, widths[i] * .43, i * 2.19, branches);
  }
  const wood = rawGeometry(), snow = rawGeometry();
  for (const run of branches) emitRoot(run, ground, origin, wood, snow);
  const snowMaterial = new T.MeshStandardMaterial({
    color: '#e1e9ef', vertexColors: true, roughness: .91, side: T.DoubleSide,
  });
  return [
    meshFrom(wood, bark, '红枫立体盘根'),
    meshFrom(snow, snowMaterial, '盘根上的积雪'),
  ];
}
