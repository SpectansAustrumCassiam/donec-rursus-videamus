import * as T from 'three';
import { GardenBatch, TAU, ink, lerp, noiseGLSL, randomSource, smooth } from './garden-geometry.js';

function hash(x, z) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const u = smooth(0, 1, x - ix), v = smooth(0, 1, z - iz);
  return lerp(lerp(hash(ix, iz), hash(ix + 1, iz), u), lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), u), v);
}

function turfAmount(x, z) {
  const seam = noise(x * .51 + 31, z * .49 - 8) - .5;
  const beds = noise(x * .27 + seam * .64, z * .24 - seam * .72);
  const brokenGround = noise(x * 1.16 - 11, z * 1.29 + 3);
  return smooth(.28, .64, beds * .69 + brokenGround * .31);
}

export function gardenGroundMaterial({ halfWidth, halfDepth, field, pathEdge, lowDetail }) {
  const width = lowDetail ? 384 : 576;
  const height = Math.round(width * halfDepth / halfWidth);
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const x = ((col + .5) / width * 2 - 1) * halfWidth;
    const z = ((row + .5) / height * 2 - 1) * halfDepth;
    const pond = field(x, z);
    const paving = pathEdge(x, z);
    const wetShore = 1 - smooth(1.004, 1.112, pond);
    const wornEdge = 1 - smooth(.06, .50, paving);
    const cover = turfAmount(x, z) * (1 - .83 * wornEdge) * smooth(.999, 1.047, pond);
    const damp = Math.max(wetShore, (.34 + .42 * noise(x * .37 + 16, z * .38)) * wornEdge);
    const i = (row * width + col) * 4;
    pixels[i] = Math.round(cover * 255);
    pixels[i + 1] = Math.round(damp * 255);
    pixels[i + 2] = Math.round(wornEdge * 255);
    pixels[i + 3] = Math.round((1 - smooth(.981, 1.015, pond)) * 255);
  }
  const coverage = new T.DataTexture(pixels, width, height);
  coverage.magFilter = T.LinearFilter;
  coverage.minFilter = T.LinearMipmapLinearFilter;
  coverage.generateMipmaps = true;
  coverage.needsUpdate = true;
  // Keep ownership on the material so the scene's shared-resource disposer finds the map.
  const material = new T.MeshStandardMaterial({ map: coverage, roughness: .9, side: T.DoubleSide });
  material.name = '湿土、苔藓与草地';
  material.customProgramCacheKey = () => 'garden-coverage-soil';
  material.onBeforeCompile = shader => {
    shader.uniforms.soilExtent = { value: new T.Vector2(halfWidth * 2, halfDepth * 2) };
    shader.uniforms.silt = { value: new T.Color('#5a6250') };
    shader.uniforms.wetSoil = { value: new T.Color('#4f4739') };
    shader.uniforms.grit = { value: new T.Color('#777367') };
    shader.uniforms.moss = { value: new T.Color('#667653') };
    shader.uniforms.lawn = { value: new T.Color('#798961') };
    shader.vertexShader = 'varying vec2 turfXZ;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n turfXZ = position.xz;');
    shader.fragmentShader = `
      varying vec2 turfXZ;
      uniform vec2 soilExtent;
      uniform vec3 silt, wetSoil, grit, moss, lawn;
      ${noiseGLSL}
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      vec4 groundMask = texture2D(map, turfXZ / soilExtent + .5);
      float matScale = length(fwidth(turfXZ));
      float crumb = gardenNoise(turfXZ * 7.4) - .5;
      float grain = (gardenNoise(turfXZ * 42.) - .5) * (1. - smoothstep(.012, .067, matScale));
      float cover = clamp(groundMask.r + crumb * .23 * (1. - groundMask.b), 0., 1.);
      vec3 dirt = mix(grit, wetSoil, clamp(.61 + groundMask.g * .44, 0., 1.));
      vec3 leaves = mix(moss, lawn, smoothstep(.37,.86,cover));
      vec3 groundTone = mix(dirt, leaves, smoothstep(.05, .72, cover));
      groundTone = mix(groundTone, silt, groundMask.a);
      diffuseColor.rgb *= groundTone * (1. + crumb * .24 + grain * .19);
    `).replace('#include <roughnessmap_fragment>', `
      float roughnessFactor = mix(.94, .54, groundMask.g * (1. - cover * .7));
    `);
  };
  return material;
}

function grassGeometry() {
  const batch = new GardenBatch(), rand = randomSource(56744);
  for (let blade = 0; blade < 8; blade++) {
    const angle = (blade + rand() * .72) * TAU / 8;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const short = blade < 3;
    const h = short ? .28 + rand() * .27 : .60 + rand() * .40;
    const bend = short ? .36 + rand() * .35 : .16 + rand() * .51;
    const width = .022 + rand() * .018, spread = .03 + rand() * .17;
    const white = ink('#ffffff', .80 + rand() * .22);
    const first = batch.positions.length / 3;
    for (let n = 0; n < 3; n++) {
      const t = n * .38;
      const out = spread + bend * t * t;
      const half = width * (n === 1 ? 1.0 : .58);
      const color = ink(white, [.59, .84, 1.12][n]);
      batch.point([dx * out - dz * half, h * t, dz * out + dx * half], color);
      batch.point([dx * out + dz * half, h * t, dz * out - dx * half], ink(color,.93));
      if (!n) continue;
      const a = first + (n - 1) * 2;
      batch.indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    batch.point([dx * (spread + bend), h, dz * (spread + bend)], ink(white, 1.13));
    batch.indices.push(first + 4, first + 5, first + 6);
  }
  const geometry = batch.geometry(), normal = geometry.attributes.normal;
  const inclined = new T.Vector3();
  for (let i = 0; i < normal.count; i++) {
    inclined.set(normal.getX(i) * .43, .92, normal.getZ(i) * .43).normalize();
    normal.setXYZ(i, inclined.x, inclined.y, inclined.z);
  }
  return geometry;
}

// Interpolate the rendered triangles so blades stay rooted even where the coarser
// terrain mesh departs slightly from the analytic walking height.
function sampleLand(geometry) {
  const { position } = geometry.attributes;
  const indices = geometry.index.array;
  const grid = new Map(), step = 3;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = position.getX(a), y = position.getY(a), z = position.getZ(a);
    const bx = position.getX(b), bz = position.getZ(b);
    const cx = position.getX(c), cz = position.getZ(c);
    const ux = bx - x, uz = bz - z, vx = cx - x, vz = cz - z;
    const area = ux * vz - uz * vx;
    if (Math.abs(area) < .000001) continue;
    const face = { x,y,z,ux,uz,vx,vz, uy:position.getY(b)-y, vy:position.getY(c)-y, inv:1/area };
    const minX = Math.floor(Math.min(x,bx,cx) / step), maxX = Math.floor(Math.max(x,bx,cx) / step);
    const minZ = Math.floor(Math.min(z,bz,cz) / step), maxZ = Math.floor(Math.max(z,bz,cz) / step);
    for (let u = minX; u <= maxX; u++) for (let v = minZ; v <= maxZ; v++) {
      const key = `${u},${v}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(face);
    }
  }
  return (x,z) => {
    const faces = grid.get(`${Math.floor(x/step)},${Math.floor(z/step)}`) ?? [];
    for (const f of faces) {
      const dx = x - f.x, dz = z - f.z;
      const u = (dx * f.vz - dz * f.vx) * f.inv;
      const v = (f.ux * dz - f.uz * dx) * f.inv;
      if (u >= -.00001 && v >= -.00001 && u + v <= 1.00001) return f.y + u * f.uy + v * f.vy;
    }
    return -Infinity;
  };
}

export function addGardenGrass(scene, land, {
  camera, lowDetail, reducedMotion, groundBlocked, pond, pathEdge, paths, halfWidth, halfDepth,
}) {
  const rand = randomSource(249292);
  const landY = sampleLand(land.geometry), cells = new Map();
  const cellSize = 12;
  const olive = new T.Color('#718357'), sage = new T.Color('#9ba786');
  const stalk = new T.Color('#8c8c68');
  const chance = lowDetail ? .72 : 1;

  function cluster(x, z, radius, amount, height) {
    const cover = turfAmount(x, z);
    if (cover < .19 || rand() > (.32 + cover * .75) * chance) return;
    const tips = Math.ceil(amount * (.32 + 1.10 * cover * cover));
    const yaw = rand() * TAU;
    for (let i = 0; i < tips; i++) {
      const turn = i * 2.399963 + yaw + rand() * .36;
      const outer = Math.sqrt((i + rand()) / tips);
      const r = radius * outer * (.74 + .23 * Math.cos(turn * 2.0 - yaw));
      const gx = x + r * Math.cos(turn), gz = z + r * Math.sin(turn);
      const metric = pond.field(gx, gz);
      const edge = pathEdge(gx, gz);
      if (metric < 1.014 || edge < .14 || groundBlocked(gx, gz)) continue;
      const y = landY(gx, gz);
      if (y < pond.waterY + .063) continue;
      const low = smooth(.12, .53, edge) * (.64 + .36 * (1 - outer));
      const size = height * (.46 + .77 * rand()) * (.41 + .59 * low);
      const shade = olive.clone().lerp(sage, .16 + .51 * rand() + .23 * cover);
      if (rand() < .17) shade.lerp(stalk, .55);
      const key = `${Math.floor(gx / cellSize)},${Math.floor(gz / cellSize)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ x: gx, y: y - .012, z: gz, yaw:rand() * TAU, size, width:.22 + rand() * .20, shade });
    }
  }

  for (const { curve, span, width } of paths) {
    const count = Math.ceil(span / .62);
    for (let n = 0; n < count; n++) {
      const t = (n + rand()) / count;
      const p = curve.getPointAt(t), direction = curve.getTangentAt(t);
      const off = (width / 2 + .28 + rand() ** 1.6 * 1.5) * (rand() < .5 ? -1 : 1);
      cluster(p.x - direction.z * off, p.z + direction.x * off, .36 + rand() * .65, 5, .15 + rand() * .16);
    }
  }
  for (let i = 0; i < 224; i++) {
    const angle = (i + rand()) * TAU / 224;
    const [x, z] = pond.shorePoint(angle, .38 + rand() * 4.0);
    cluster(x, z, .48 + rand() * .75, 7, .17 + rand() * .26);
  }
  for (let x = -halfWidth + 4; x < halfWidth - 3; x += 4) {
    for (let z = -halfDepth + 4; z < halfDepth - 3; z += 4) {
      cluster(x + rand() * 3.4, z + rand() * 3.4, .85 + rand() * .93, 5, .12 + rand() * .15);
    }
  }

  const clock = { value: 0 };
  const range = lowDetail ? 30 : 43;
  const geometry = grassGeometry();
  const material = new T.MeshLambertMaterial({ vertexColors:true, side:T.DoubleSide });
  material.customProgramCacheKey = () => 'garden-tuft-sway';
  material.onBeforeCompile = shader => {
    shader.uniforms.grassTime = clock;
    shader.uniforms.grassRange = { value: range };
    shader.vertexShader = 'uniform float grassTime, grassRange;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec2 root = instanceMatrix[3].xz;
      float gust = sin(dot(root, vec2(.88,.53)) + grassTime * 1.44);
      float flutter = sin(dot(root, vec2(2.6,-1.81)) + grassTime * 2.33);
      float flex = (.13 * gust + .045 * flutter) * position.y * position.y;
      vec2 wind = vec2(.94,.35) * flex;
      transformed.x += dot(wind, normalize(instanceMatrix[0].xz));
      transformed.z += dot(wind, normalize(instanceMatrix[2].xz));
      transformed *= 1. - smoothstep(grassRange - 7., grassRange, distance(root, cameraPosition.xz));
    `);
    // Transmitted light keeps the back faces from reading as black spikes.
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * .19;
    `);
  };
  const cover = new T.Group();
  cover.name = '园路与池边的细草';
  scene.add(cover);
  const transform = new T.Object3D();
  const batches = [];
  for (const plants of cells.values()) {
    const mesh = new T.InstancedMesh(geometry, material, plants.length);
    mesh.receiveShadow = true;
    for (const [index, plant] of plants.entries()) {
      transform.position.set(plant.x, plant.y, plant.z);
      transform.rotation.y = plant.yaw;
      transform.scale.set(plant.width, plant.size, plant.width);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, plant.shade);
    }
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += .14;
    cover.add(mesh);
    batches.push(mesh);
  }
  return {
    update(delta) {
      if (!reducedMotion) clock.value += delta;
      if (!camera) return;
      for (const mesh of batches) {
        const { center, radius } = mesh.boundingSphere;
        // Replace the outside detail with the matching ground mask before it reads as a lattice.
        mesh.visible = Math.hypot(camera.position.x - center.x, camera.position.z - center.z) < range + radius;
      }
    },
  };
}
