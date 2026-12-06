import * as T from 'three';
import { seeded } from './coast-atmosphere.js';
import { ridgeDistance, trailBlend } from './island-ridge.js';
import { createIslandWalkingSurface } from './island-walking-surface.js';

function plantGeometry(next, flowers) {
  const positions = [];
  const colors = [];
  const leaf = new T.Color('#647444');
  const stalk = new T.Color('#654d32');
  // Yellow bloom tones from BakedVoxelLighting's flowers-yellow.png, lifted for sunset.
  const petals = ['#ffcf23', '#ffdc37', '#f0c612', '#ffe352', '#ffd213'].map(hex => new T.Color(hex));
  const center = new T.Color('#e7a318');
  function triangle(a, b, c, ca, cb = ca, cc = ca) {
    positions.push(...a, ...b, ...c);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  }
  for (let i = 0; i < (flowers ? 5 : 9); i++) {
    const angle = next() * Math.PI * 2;
    const spread = Math.sqrt(next()) * (flowers ? .117 : .095);
    const x = Math.cos(angle) * spread;
    const z = Math.sin(angle) * spread;
    const h = .52 + next() * .45;
    const bend = (flowers ? .035 : .12) + next() * .058;
    const dx = Math.cos(angle) * bend;
    const dz = Math.sin(angle) * bend;
    const halfWidth = (flowers ? .003 : .009) + next() * .004;
    const wx = -Math.sin(angle) * halfWidth;
    const wz = Math.cos(angle) * halfWidth;
    const left = [x + wx, 0, z + wz];
    const right = [x - wx, 0, z - wz];
    const midLeft = [x + dx * .42 + wx * .73, h * .59, z + dz * .42 + wz * .73];
    const midRight = [x + dx * .42 - wx * .73, h * .59, z + dz * .42 - wz * .73];
    const tip = [x + dx, h, z + dz];
    triangle(left, right, midLeft, stalk, stalk, leaf);
    triangle(right, midRight, midLeft, stalk, leaf, leaf);
    triangle(midLeft, midRight, tip, leaf);
    if (!flowers) continue;
    for (const sign of [-1, 1]) {
      const offset = sign * (.034 + next() * .016);
      const joint = [x + dx * .25, h * (.34 + .1 * sign), z + dz * .25];
      const blade = [joint[0] + Math.cos(angle) * offset, joint[1] + .23, joint[2] + Math.sin(angle) * offset];
      triangle(joint, [blade[0] + wz * 3, blade[1] - .055, blade[2] - wx * 3], blade, leaf);
    }
    // Five stems per clump. Each rapeseed flower has four rounded petals.
    const pigment = petals[Math.floor(next() * petals.length)];
    const inner = pigment.clone().multiplyScalar(.78);
    const radius = .021 + next() * .013;
    const rotation = next() * Math.PI * 2;
    const tilt = .35 + next() * .54;
    const point = (a, r, lift) => {
      const bx = Math.cos(a) * r;
      const bz = Math.sin(a) * r;
      // The tilted and cupped heads catch light even at the low gameplay camera.
      return [tip[0] + bx, tip[1] + (bz * tilt + lift) * 5, tip[2] + bz];
    };
    for (let p = 0; p < 4; p++) {
      const a = rotation + p * Math.PI / 2;
      const cup = point(a, radius * .57, .002);
      const rim = [
        tip,
        point(a - .55, radius * .47, .002),
        point(a - .50, radius * .82, .004),
        point(a - .25, radius, .005),
        point(a + .25, radius, .005),
        point(a + .50, radius * .82, .004),
        point(a + .55, radius * .47, .002),
      ];
      for (let j = 0; j < rim.length; j++) {
        const k = (j + 1) % rim.length;
        triangle(cup, rim[k], rim[j], pigment, k === 0 ? inner : pigment, j === 0 ? inner : pigment);
      }
      const pollen = point(a, 0, .006);
      triangle(pollen, point(a + Math.PI / 4, radius * .19, .0045),
        point(a - Math.PI / 4, radius * .19, .0045), center);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function addIslandPlants(scene, { ground, plantable, rocks }, clock, wind) {
  const next = seeded(77123);
  const matrix = new T.Object3D();
  const tint = new T.Color();
  const trailSurface = createIslandWalkingSurface(scene, { ground, rocks });
  const footprintDirections = Array.from({ length: 8 }, (_, i) => {
    const angle = i * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle)];
  });
  function plantBed(flowers, spacing) {
    const instances = [];
    for (let z = -7.5; z < 9.9; z += spacing) {
      for (let x = -3.7; x < 3.7; x += spacing) {
        const px = x + (next() - .5) * spacing;
        const pz = z + (next() - .5) * spacing;
        const distance = ridgeDistance(px, pz);
        if (distance < .06 || ground(px, pz) < .27) continue;
        const pocket = .52 + .22 * Math.sin(px * 3.1 + pz * 1.4)
          + .17 * Math.cos(px * 5.2 - pz * 3.7) + .09 * Math.sin(pz * 8.5 + px * 7.3);
        const density = plantable(px, pz) * (flowers ? .08 + .90 * pocket : .53 + .36 * pocket);
        if (next() > density) continue;
        const scale = .61 + next() * .65;
        const height = flowers ? .14 + next() * .15 : .10 + next() * .14;
        instances.push({ px, pz, scale, height, turn: next() * 2 * Math.PI, tone: .58 + .42 * next() });
      }
    }

    const material = new T.MeshStandardMaterial({
      roughness: .92,
      vertexColors: true,
      side: T.DoubleSide,
    });
    material.customProgramCacheKey = () => 'ridge-vegetation-wind';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = clock;
      shader.uniforms.uWind = { value: wind };
      shader.vertexShader = 'uniform float uTime; uniform vec2 uWind;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
          #include <begin_vertex>
          vec2 anchor = instanceMatrix[3].xz;
          float shift = dot(anchor, vec2(.84, 1.39));
          float gust = .041 + .022 * sin(uTime * 2.1 + shift) + .012 * sin(uTime * 6.0 + shift * 1.7);
          vec2 bend = uWind * transformed.y * transformed.y * gust;
          transformed += transpose(mat3(instanceMatrix)) * vec3(bend.x, 0., bend.y);
        `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
          outgoingLight += diffuseColor.rgb * .29;
          #include <opaque_fragment>
        `);
    };

    const geometry = plantGeometry(next, flowers);
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const canopyRadius = Math.hypot(Math.max(-min.x, max.x), Math.max(-min.z, max.z));
    const mesh = new T.InstancedMesh(geometry, material, instances.length);
    mesh.name = flowers ? '石缝里的黄色油菜花' : '岩肩上的矮草';
    for (const [i, { px, pz, scale, height, turn, tone }] of instances.entries()) {
      const trail = trailBlend(px, pz);
      const floor = trail > 0 ? trailSurface(px, pz) : ground(px, pz);
      let stemHeight = height;
      if (trail > 0) {
        // Leave headroom over the downhill side of each clump as well as its root.
        const radius = Math.max(.10, canopyRadius * scale);
        let lowest = floor;
        for (const [dx, dz] of footprintDirections) {
          lowest = Math.min(lowest, trailSurface(px + dx * radius, pz + dz * radius),
            trailSurface(px + dx * radius * .5, pz + dz * radius * .5));
        }
        const trailHeight = Math.max(.044, lowest - floor + .085) / max.y;
        stemHeight = T.MathUtils.lerp(height, Math.min(height, trailHeight), trail);
      }
      matrix.position.set(px, floor - .012, pz);
      matrix.scale.set(scale, stemHeight, scale);
      matrix.rotation.y = turn;
      matrix.updateMatrix();
      mesh.setMatrixAt(i, matrix.matrix);
      tint.setRGB(tone, tone, tone);
      mesh.setColorAt(i, tint);
    }
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  plantBed(false, .087);
  plantBed(true, .111);
}
