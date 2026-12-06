import { Box3, DataTexture, LinearFilter, RGFormat, Vector3, Vector4 } from 'three';

const texelSize = .032;
const heightBase = -1;
const heightRange = 2.5;
const maxWetHeight = .75;

// Rasterize the nearest rock surface seen from above once, in world coordinates.
// Waves sample this as a shallow-water depth without a second render pass.
export function createRockContactField(rocks) {
  rocks.updateWorldMatrix(true, false);
  const box = new Box3().setFromObject(rocks);
  const minX = Math.floor(box.min.x / texelSize) * texelSize - texelSize;
  const minZ = Math.floor(box.min.z / texelSize) * texelSize - texelSize;
  const width = Math.ceil((box.max.x - minX) / texelSize) + 1;
  const depth = Math.ceil((box.max.z - minZ) / texelSize) + 1;
  const heights = new Float32Array(width * depth);
  heights.fill(-Infinity);

  const positions = rocks.geometry.getAttribute('position');
  const index = rocks.geometry.index;
  const count = index?.count ?? positions.count;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  function vertex(target, i) {
    return target.fromBufferAttribute(positions, index ? index.getX(i) : i).applyMatrix4(rocks.matrixWorld);
  }

  for (let i = 0; i < count; i += 3) {
    vertex(a, i);
    vertex(b, i + 1);
    vertex(c, i + 2);
    const abX = b.x - a.x, abZ = b.z - a.z;
    const acX = c.x - a.x, acZ = c.z - a.z;
    const area = abZ * acX - abX * acZ;
    if (area <= 1e-10) continue;

    const x0 = Math.ceil((Math.min(a.x, b.x, c.x) - minX) / texelSize - .5);
    const x1 = Math.floor((Math.max(a.x, b.x, c.x) - minX) / texelSize - .5);
    const z0 = Math.ceil((Math.min(a.z, b.z, c.z) - minZ) / texelSize - .5);
    const z1 = Math.floor((Math.max(a.z, b.z, c.z) - minZ) / texelSize - .5);
    const abY = b.y - a.y, acY = c.y - a.y;
    const invArea = 1 / area;

    for (let z = z0; z <= z1; z++) {
      const dz = minZ + (z + .5) * texelSize - a.z;
      for (let x = x0; x <= x1; x++) {
        const dx = minX + (x + .5) * texelSize - a.x;
        const u = (dz * acX - dx * acZ) * invArea;
        const v = (dx * abZ - dz * abX) * invArea;
        if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue;
        const pixel = z * width + x;
        heights[pixel] = Math.max(heights[pixel], a.y + u * abY + v * acY);
      }
    }
  }

  const data = new Uint8Array(heights.length * 2);
  for (let i = 0; i < heights.length; i++) {
    const height = heights[i];
    // Discard dry tops after resolving overlaps so they still hide a lower rock.
    if (height < heightBase || height > maxWetHeight) continue;
    data[i * 2] = Math.round(255 * (height - heightBase) / heightRange);
    data[i * 2 + 1] = 255;
  }

  // R stores the encoded height premultiplied by mask G. The shader can divide
  // them after linear filtering without averaging empty ocean into the rock.
  const texture = new DataTexture(data, width, depth, RGFormat);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return { texture, bounds: new Vector4(minX, minZ, width * texelSize, depth * texelSize) };
}
