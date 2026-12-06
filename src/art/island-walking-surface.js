import { Vector3 } from 'three';

const cellSize = .25;
const edgeTolerance = 1e-8;
const cell = coordinate => Math.floor(coordinate / cellSize);
const cellKey = (x, z) => `${x},${z}`;

function indexSurface(cells, root) {
  if (!root) return;
  root.updateWorldMatrix(true, true);
  const a = new Vector3(), b = new Vector3(), c = new Vector3();

  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.index;
    const vertex = (target, i) => target.fromBufferAttribute(positions, index ? index.getX(i) : i)
      .applyMatrix4(mesh.matrixWorld);
    const count = index?.count ?? positions.count;

    for (let i = 0; i < count; i += 3) {
      vertex(a, i);
      vertex(b, i + 1);
      vertex(c, i + 2);
      const abX = b.x - a.x, abZ = b.z - a.z;
      const acX = c.x - a.x, acZ = c.z - a.z;
      // 只收录从上方能踩到的表面，立面和底面不参与高度计算。
      const crossY = abZ * acX - abX * acZ;
      if (crossY <= 1e-10) continue;

      const face = {
        x: a.x, y: a.y, z: a.z, abX, abY: b.y - a.y, abZ, acX, acY: c.y - a.y, acZ,
        inverseArea: 1 / crossY,
      };
      const minX = cell(Math.min(a.x, b.x, c.x)), maxX = cell(Math.max(a.x, b.x, c.x));
      const minZ = cell(Math.min(a.z, b.z, c.z)), maxZ = cell(Math.max(a.z, b.z, c.z));
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          const key = cellKey(x, z);
          const bucket = cells.get(key);
          if (bucket) bucket.push(face);
          else cells.set(key, [face]);
        }
      }
    }
  });
}

// 脚掌和身体共用石面的三角形索引，避免每帧对整个岛屿做多次射线检测。
export function createIslandWalkingSurface(scene, world) {
  const cells = new Map();
  indexSurface(cells, scene.getObjectByName('石脊与沿脊小径'));
  indexSurface(cells, world.rocks);
  const mossRocks = scene.getObjectByName('岛边与门旁的苔石');
  let indexedRocks = 0;

  return (x, z) => {
    // GLB 异步加载，每块苔石放定后只加入一次。
    while (mossRocks && indexedRocks < mossRocks.children.length) {
      indexSurface(cells, mossRocks.children[indexedRocks++]);
    }
    let height = -Infinity;
    const bucket = cells.get(cellKey(cell(x), cell(z)));
    if (bucket) {
      for (const face of bucket) {
        const dx = x - face.x, dz = z - face.z;
        const u = (dz * face.acX - dx * face.acZ) * face.inverseArea;
        const v = (dx * face.abZ - dz * face.abX) * face.inverseArea;
        if (u >= -edgeTolerance && v >= -edgeTolerance && u + v <= 1 + edgeTolerance) {
          height = Math.max(height, face.y + u * face.abY + v * face.acY);
        }
      }
    }
    const stoneHeight = world.reliefHeight?.(x, z) ?? -Infinity;
    height = Math.max(height, stoneHeight);
    return Number.isFinite(height) ? height : world.ground(x, z);
  };
}
