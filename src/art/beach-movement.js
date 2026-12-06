import { Line3, MathUtils, Vector3 } from 'three';
import { beachDistance, constrainLand } from './coast-land.js';
import { createBeachManualMovement } from './beach-manual-movement.js';

const seatDistance = .50;
const rockClearance = .50;
const capsuleFront = .44;
const capsuleBack = .77;
const stepLength = .075;
const routeCell = .19;
const epsilon = .0001;
const noRocks = [];
const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function heightOnTriangle(x, z, a, b, c) {
  const uX = b.x - a.x, uZ = b.z - a.z;
  const vX = c.x - a.x, vZ = c.z - a.z;
  const determinant = uX * vZ - uZ * vX;
  if (Math.abs(determinant) < 1e-9) return -Infinity;
  const u = ((x - a.x) * vZ - (z - a.z) * vX) / determinant;
  const v = (uX * (z - a.z) - uZ * (x - a.x)) / determinant;
  if (Math.min(u, v, 1 - u - v) < -epsilon) return -Infinity;
  return a.y + u * (b.y - a.y) + v * (c.y - a.y);
}

// Sample the rendered sand, including the alternating triangle diagonals.
function sandHeight(terrain, fallback) {
  const vertices = terrain.geometry.getAttribute('position');
  const index = terrain.geometry.index;
  let stride = 1;
  while (stride < vertices.count && vertices.getX(stride) > vertices.getX(stride - 1)) stride++;
  const rows = vertices.count / stride;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  return (x, z) => {
    if (x < vertices.getX(0) || x > vertices.getX(stride - 1)) return fallback(x, z);
    let left = 0, right = stride - 1;
    while (right - left > 1) {
      const mid = (left + right) >> 1;
      if (x < vertices.getX(mid)) right = mid;
      else left = mid;
    }
    const u = (x - vertices.getX(left)) / (vertices.getX(right) - vertices.getX(left));
    const rowZ = row => MathUtils.lerp(vertices.getZ(row * stride + left), vertices.getZ(row * stride + right), u);
    let low = 0, high = rows - 1;
    if (z < rowZ(low) || z > rowZ(high)) return fallback(x, z);
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (z < rowZ(mid)) high = mid;
      else low = mid;
    }
    const face = 6 * (low * (stride - 1) + left);
    const sample = offset => heightOnTriangle(x, z,
      a.fromBufferAttribute(vertices, index.getX(offset)),
      b.fromBufferAttribute(vertices, index.getX(offset + 1)),
      c.fromBufferAttribute(vertices, index.getX(offset + 2)));
    const y = sample(face);
    if (Number.isFinite(y)) return y;
    const other = sample(face + 3);
    return Number.isFinite(other) ? other : fallback(x, z);
  };
}

function convexOutline(points) {
  const turn = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  function chain(ordered) {
    const result = [];
    for (const point of ordered) {
      while (result.length > 1 && turn(result.at(-2), result.at(-1), point) <= epsilon) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  }
  points.sort((a, b) => a.x - b.x || a.z - b.z);
  return [...chain(points), ...chain(points.slice().reverse())];
}

function rockColliders(mesh, sand) {
  mesh.updateWorldMatrix(true, false);
  const positions = mesh.geometry.getAttribute('position');
  const indices = mesh.geometry.index;
  // The reef mesh batches independent rocks, connected only within their own triangles.
  const sets = Int32Array.from({ length: positions.count }, (_, i) => i);
  function root(i) {
    while (sets[i] !== i) {
      sets[i] = sets[sets[i]];
      i = sets[i];
    }
    return i;
  }
  for (let i = 0; i < indices.count; i += 3) {
    const id = root(indices.getX(i));
    sets[root(indices.getX(i + 1))] = id;
    sets[root(indices.getX(i + 2))] = id;
  }
  const groups = new Map();
  const world = Array.from({ length: positions.count }, (_, i) =>
    new Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
  for (let i = 0; i < world.length; i++) {
    const id = root(i);
    if (!groups.has(id)) groups.set(id, { points: [], triangles: [] });
    groups.get(id).points.push(world[i]);
  }
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i);
    groups.get(root(a)).triangles.push([world[a], world[indices.getX(i + 1)], world[indices.getX(i + 2)]]);
  }

  const blockers = [], steps = [];
  for (const { points, triangles } of groups.values()) {
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minZ = Math.min(...points.map(p => p.z)), maxZ = Math.max(...points.map(p => p.z));
    const bounds = { minX, maxX, minZ, maxZ };
    const rise = Math.max(...points.map(p => p.y - sand(p.x, p.z)));
    if (rise < .008) continue;
    if (rise <= .065) {
      steps.push({ ...bounds, triangles });
      continue;
    }
    const outline = convexOutline(points);
    if (outline.length < 3) continue;
    const faces = outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const x = (b.z - a.z) / length, z = (a.x - b.x) / length;
      return { x, z, end: x * a.x + z * a.z };
    });
    blockers.push({ ...bounds, outline, faces });
  }
  return { blockers, steps };
}

function insideBounds(x, z, bounds, margin = 0) {
  return x >= bounds.minX - margin && x <= bounds.maxX + margin
    && z >= bounds.minZ - margin && z <= bounds.maxZ + margin;
}

function headingTo(from, to) {
  return Math.atan2(from.x - to.x, from.z - to.z);
}

export function createBeachMovement(coast, watcher, seatHeading = -.32) {
  const sand = sandHeight(coast.terrain, coast.ground);
  const { blockers, steps } = rockColliders(coast.obstacles[0], sand);
  const body = new Line3();
  const closest = new Vector3(), watcherPoint = new Vector3(watcher.x, 0, watcher.z);
  const push = new Vector3(), trial = new Vector3(), checked = new Vector3();
  const forward = new Vector3(-Math.sin(seatHeading), 0, -Math.cos(seatHeading));
  const setBody = (position, heading) => {
    const x = -Math.sin(heading), z = -Math.cos(heading);
    body.start.set(position.x - x * capsuleBack, 0, position.z - z * capsuleBack);
    body.end.set(position.x + x * capsuleFront, 0, position.z + z * capsuleFront);
  };

  const ground = (x, z) => {
    let y = sand(x, z);
    for (const pebble of steps) {
      if (!insideBounds(x, z, pebble)) continue;
      for (const [a, b, c] of pebble.triangles) y = Math.max(y, heightOnTriangle(x, z, a, b, c));
    }
    return y;
  };

  // The BVH example separates the capsule along the closest surface normal. On this
  // walking surface take only the horizontal correction, so the existing leg IK
  // stays responsible for supporting each paw at its sampled height.
  function rockCorrection(rock) {
    let depth = Infinity, normalX = 0, normalZ = 0;
    function testAxis(x, z, limit) {
      const near = Math.min(body.start.x * x + body.start.z * z, body.end.x * x + body.end.z * z);
      const overlap = rockClearance - (near - limit);
      if (overlap < depth) {
        depth = overlap;
        normalX = x;
        normalZ = z;
      }
      return overlap <= epsilon;
    }
    for (const face of rock.faces) {
      if (testAxis(face.x, face.z, face.end)) return false;
    }
    for (const vertex of rock.outline) {
      body.closestPointToPoint(vertex, true, closest);
      const dx = closest.x - vertex.x, dz = closest.z - vertex.z;
      const len = Math.hypot(dx, dz);
      if (len <= epsilon) continue;
      const x = dx / len, z = dz / len;
      const end = Math.max(...rock.outline.map(p => p.x * x + p.z * z));
      if (testAxis(x, z, end)) return false;
    }
    push.set(normalX * depth, 0, normalZ * depth);
    return true;
  }

  function watcherCorrection(position) {
    body.closestPointToPoint(watcherPoint, true, closest);
    let dx = closest.x - watcher.x, dz = closest.z - watcher.z;
    const distance = Math.hypot(dx, dz);
    if (distance >= seatDistance - epsilon) return false;
    if (distance <= epsilon) {
      dx = position.x - watcher.x;
      dz = position.z - watcher.z;
      if (Math.hypot(dx, dz) <= epsilon) dx = 1;
    }
    const scale = (seatDistance - distance) / Math.hypot(dx, dz);
    push.set(dx * scale, 0, dz * scale);
    return true;
  }

  function blocked(position, heading) {
    setBody(position, heading);
    if (watcherCorrection(position)) return true;
    return blockers.some(rock => insideBounds(position.x, position.z, rock, capsuleBack + rockClearance)
      && rockCorrection(rock));
  }

  function manualContact(position, heading, normal) {
    checked.copy(position);
    constrainLand(checked, true, noRocks);
    const x = checked.x - position.x, z = checked.z - position.z;
    if (Math.abs(x) > epsilon) {
      normal.set(Math.sign(x), 0, 0);
      return true;
    }
    if (z > epsilon) {
      const slope = (beachDistance(position.x + .01, position.z) - beachDistance(position.x - .01, position.z)) / .02;
      normal.set(slope, 0, .952).normalize();
      return true;
    }
    if (z < -epsilon) {
      normal.set(0, 0, -1);
      return true;
    }
    if (!blocked(position, heading)) return false;
    normal.copy(push).normalize();
    return true;
  }

  function resolve(position, heading) {
    for (let i = 0; i < 8; i++) {
      constrainLand(position, true, noRocks);
      setBody(position, heading);
      if (watcherCorrection(position)) {
        position.add(push);
        continue;
      }
      const rock = blockers.find(rock => insideBounds(position.x, position.z, rock, capsuleBack + rockClearance)
        && rockCorrection(rock));
      if (!rock) return;
      position.add(push);
    }
    constrainLand(position, true, noRocks);
  }

  function constrain(position, previous, heading, keepHeading = false) {
    const dx = position.x - previous.x, dz = position.z - previous.z;
    const distance = Math.hypot(dx, dz);
    const count = Math.max(1, Math.ceil(distance / stepLength));
    const turn = !keepHeading && distance > epsilon ? headingTo(previous, position) - heading : 0;
    const anticipatedHeading = heading + Math.atan2(Math.sin(turn), Math.cos(turn)) * .48;
    position.copy(previous);
    for (let i = 0; i < count; i++) {
      trial.copy(position);
      position.x += dx / count;
      position.z += dz / count;
      resolve(position, anticipatedHeading);
      if (blocked(position, heading)) resolve(position, heading);
      if (blocked(position, heading) || blocked(position, anticipatedHeading)) position.copy(trial);
    }
    position.y = ground(position.x, position.z);
  }

  function clearPath(from, to, heading = headingTo(from, to)) {
    const count = Math.max(1, Math.ceil(from.distanceTo(to) / stepLength));
    for (let i = 1; i <= count; i++) {
      trial.lerpVectors(from, to, i / count);
      checked.copy(trial);
      constrainLand(checked, true, noRocks);
      if (trial.distanceToSquared(checked) > epsilon ** 2 || blocked(trial, heading)) return false;
    }
    return true;
  }

  const point = (x, z) => new Vector3(x, ground(x, z), z);

  // As in the reference PathPlanner, try a direct path, then search an eight-way
  // grid and simplify it with the same collision tests used for each movement step.
  function planRoute(start, target) {
    if (clearPath(start, target)) return [target];
    const first = { i: 0, j: 0, position: start, cost: 0, estimate: start.distanceTo(target) };
    const open = [first], visited = new Map([['0,0', first]]);
    while (open.length) {
      let next = 0;
      for (let n = 1; n < open.length; n++) {
        if (open[n].estimate < open[next].estimate) next = n;
      }
      const [node] = open.splice(next, 1);
      if (visited.get(node.i + ',' + node.j) !== node) continue;
      if (clearPath(node.position, target)) {
        const path = [target];
        let pivot = target;
        for (let cell = node; cell.parent; cell = cell.parent) {
          if (clearPath(cell.parent.position, pivot)) continue;
          path.unshift(cell.position);
          pivot = cell.position;
        }
        return path;
      }
      for (const [dx, dz] of neighbors) {
        const i = node.i + dx, j = node.j + dz;
        const x = start.x + i * routeCell, z = start.z + j * routeCell;
        if (Math.hypot(x - watcher.x, z - watcher.z) > 3.2) continue;
        const key = i + ',' + j;
        const cost = node.cost + routeCell * Math.hypot(dx, dz);
        if (cost >= (visited.get(key)?.cost ?? Infinity)) continue;
        const position = point(x, z);
        if (!clearPath(node.position, position)) continue;
        const cell = { i, j, cost, position, parent: node, estimate: cost + 2 * position.distanceTo(target) };
        visited.set(key, cell);
        open.push(cell);
      }
    }
    return null;
  }

  function route(position, heading = seatHeading) {
    const side = new Vector3(Math.cos(seatHeading), 0, -Math.sin(seatHeading));
    let shortest = null, length = Infinity;
    for (const sign of [1, -1]) {
      const seat = point(watcher.x + side.x * seatDistance * sign, watcher.z + side.z * seatDistance * sign);
      const onTangent = side.dot(trial.copy(position).sub(seat));
      const yaw = Math.atan2(Math.sin(heading - seatHeading), Math.cos(heading - seatHeading));
      if (Math.abs(onTangent) < .006 && Math.abs(yaw) < .03 &&
          trial.dot(forward) <= .004 && clearPath(position, seat, seatHeading)) return [seat];
      const ingress = point(seat.x - forward.x * 1.38, seat.z - forward.z * 1.38);
      if (!clearPath(ingress, seat, seatHeading)) continue;
      let path = planRoute(position, ingress);
      if (!path) {
        // A fox that's already alongside him may need room to turn. It can
        // back out along its capsule's current axis before taking the path.
        for (const step of [.38, .75, 1.15, -.38, -.75]) {
          const retreat = point(position.x + Math.sin(heading) * step, position.z + Math.cos(heading) * step);
          if (!clearPath(position, retreat, heading)) continue;
          const exitPath = planRoute(retreat, ingress);
          if (!exitPath) continue;
          retreat.heading = heading;
          path = [retreat, ...exitPath];
          break;
        }
      }
      if (!path) continue;
      const total = path.reduce((sum, waypoint, i) => sum + waypoint.distanceTo(path[i - 1] || position), 0);
      if (total < length) {
        shortest = [...path, seat];
        length = total;
      }
    }
    return shortest;
  }

  const manual = createBeachManualMovement(ground, manualContact);
  return { constrain, ground, route, seatHeading, ...manual };
}
