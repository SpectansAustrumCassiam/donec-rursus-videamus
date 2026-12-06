import * as T from 'three';
import { GardenBatch, TAU, grainMaterial, ink, matte, mixInk, randomSource } from './garden-geometry.js';
import { lance } from './garden-meadow.js';
import { terrain } from './garden-land.js';

// 一枝小叶绘成透明纹理，错落叠成树冠。枝叶之间的透光孔也参与投影。
function leafySprig() {
  const n = 128, pixels = new Uint8Array(n * n * 4), rand = randomSource(5972);
  function leaf(cx, cy, dx, dy, width, tone) {
    const length = Math.hypot(dx, dy);
    const x0 = Math.max(0, Math.floor(cx - length - width));
    const x1 = Math.min(n - 1, Math.ceil(cx + length + width));
    const y0 = Math.max(0, Math.floor(cy - length - width));
    const y1 = Math.min(n - 1, Math.ceil(cy + length + width));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = ((x - cx) * dx + (y - cy) * dy) / (length * length);
      if (t <= 0 || t >= 1) continue;
      const v = ((x - cx) * dy - (y - cy) * dx) / length;
      const radius = width * Math.sin(t * Math.PI) ** 0.72;
      if (Math.abs(v) > radius) continue;
      const k = 4 * (y * n + x);
      const light = tone + (v >= 0 ? 14 : -9) + t * 21 + 5 * Math.sin(t * 19 + Math.abs(v));
      pixels[k] = light * 1.01;
      pixels[k + 1] = light;
      pixels[k + 2] = light * 0.95;
      pixels[k + 3] = Math.min(255, (radius - Math.abs(v)) * 290);
    }
  }
  for (let branch = 0; branch < 6; branch++) {
    const scale = 0.72 + rand() * 0.28;
    const angle = (branch - 2.5) * 0.40 + (rand() - 0.5) * 0.22;
    const vx = Math.sin(angle), vy = Math.cos(angle);
    const ox = 58 + branch * 1.7, oy = 7 + rand() * 20;
    leaf(ox, oy, vx * 92 * scale, vy * 92 * scale, 1.05, 131);
    for (let k = 0; k < 13; k++) {
      const t = (k + 0.5) / 13, side = k % 2 ? -1 : 1;
      const turn = angle + side * (0.7 + rand() * 0.65);
      const len = (10 + 7 * Math.sin(t * Math.PI) + rand() * 5) * scale;
      leaf(ox + vx * t * 92 * scale, oy + vy * t * 92 * scale,
        Math.sin(turn) * len, Math.cos(turn) * len, 2.7 + rand() * 1.7, 156 + rand() * 52);
    }
  }
  const map = new T.DataTexture(pixels, n, n);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export function plantGrove(scene, time, solids, obstacles) {
  const rand = randomSource(56133), wood = new GardenBatch(), twigs = new GardenBatch();
  const bamboo = new GardenBatch(), leaves = new GardenBatch(), crowns = [];
  function tree(x, z, scale, kind, distant = false) {
    const y = terrain(x, z), turn = rand() * TAU;
    const pos = (a, h, b) => [x + a * scale, y + h * scale, z + b * scale];
    const bark = kind === 'willow' ? '#726c52' : '#665a4b';
    const trunk = [pos(0, -.08, 0), pos(.12,.62,.08), pos(-.12,1.56,.09),
      pos(-.20,2.38,-.11), pos(.18,3.24,-.18), pos(.32,4.05,-.30)];
    wood.tube(trunk, [.32,.23,.17,.134,.079,.024].map(v => v * scale), bark, 10);
    if (!distant) solids.push([x, z, .27 * scale]);
    const limbs = distant ? 5 : 8;
    for (let i = 0; i < limbs; i++) {
      const a = turn + i * 2.399 + rand() * .29, dx = Math.cos(a), dz = Math.sin(a);
      const tier = i / limbs, h = 1.42 + 2.45 * tier;
      const spread = (2.04 - .94 * tier) * (.90 + rand() * .37);
      const tipY = h + .89 + rand() * .48;
      const tip = pos(dx * spread, tipY, dz * spread);
      const next = trunk.findIndex(p => p[1] >= y + h * scale);
      const low = trunk[next-1], high = trunk[next];
      const u = (y + h*scale - low[1]) / (high[1]-low[1]);
      const foot = low.map((v,k)=>T.MathUtils.lerp(v,high[k],u));
      const knuckle = pos(dx * spread * .68,h + .52,dz * spread * .67);
      wood.tube([foot, pos(dx * spread * .38,h + .31,dz * spread * .27),knuckle,tip],
        [.105,.084,.056,.013].map(v => v * scale * (1 - tier * .42)), bark, 7);
      const forks = distant ? 3 : 5;
      for (let j = 0; j < forks; j++) {
        const b = a + (j / (forks - 1) - .5) * 2.75 + (rand() - .5) * .34;
        const span = .51 + rand() * .62;
        const u = .70 + .30 * rand();
        const ex = dx * spread * u + Math.cos(b) * span;
        const ez = dz * spread * u + Math.sin(b) * span;
        const eh = tipY + .12 + rand() * .64;
        const end = pos(ex, eh, ez);
        const attach = knuckle.map((v,k)=>T.MathUtils.lerp(v,tip[k],(u-.68)/.32));
        wood.tube([attach,
          pos(dx * spread * u + Math.cos(b) * span * .45,eh - .28,dz * spread * u + Math.sin(b) * span * .45),
          end], [.050 * scale,.030 * scale,.007 * scale], bark, 5);
        const cardCount = distant ? 13 : 21;
        for (let k = 0; k < cardCount; k++) {
          const az = rand() * TAU, r = Math.sqrt(rand()) * .91;
          const height = .48 * Math.sqrt(1 - r * r) * (rand() * 1.9 - .65);
          const light = T.MathUtils.clamp(.35 + height * .55 + rand() * .30 - Math.cos(az) * r * .12, 0, 1);
          const pigment = kind === 'maple' ? mixInk('#794452','#c47b64',light)
            : kind === 'willow' ? mixInk('#426e56','#99b46e',light) : mixInk('#315d51','#83a36c',light);
          const size = scale * (.81 + rand() * .90) * (distant ? 1.25 : 1);
          crowns.push([end[0] + Math.cos(az) * r * scale, end[1] + height * scale,
            end[2] + Math.sin(az) * r * scale, rand() * TAU, rand() * 1.5 - .7,
            rand() * 1.5 - .75, size, pigment]);
        }
        if (kind !== 'willow' || distant) continue;
        // 垂柳的细梢落到水面上方，叶序沿一根弯曲的细枝交替展开。
        for (let k = 0; k < 5; k++) {
          const c = b + (rand() - .5) * 1.8, length = (.95 + rand() * 1.35) * scale;
          const s = .28 + rand() * .40, vx = Math.cos(c) * s * scale, vz = Math.sin(c) * s * scale;
          const trace = (u) => [end[0] + vx * (1 - Math.exp(-4 * u)), end[1] + .09 * scale - length * u,
            end[2] + vz * (1 - Math.exp(-4 * u)) + .06 * scale * Math.sin(u * 5 + c)];
          twigs.tube([trace(0),trace(.25),trace(.62),trace(1)], [.014,.010,.006,.002].map(v => v * scale),
            '#7b8153', 3);
          for (let n = 1; n < 14; n++) {
            const u = n / 14, p = trace(u), side = n % 2 ? 1 : -1;
            const l = scale * (.145 + rand() * .10) * (1 - .35 * u);
            lance(leaves, p, [p[0] + Math.cos(c + side * 1.12) * l * .66,
              p[1] - l * (.65 + rand() * .26), p[2] + Math.sin(c + side * 1.12) * l * .66],
              l * .099, c, mixInk('#67895c','#adbc7d',u * .38 + rand() * .5));
          }
        }
      }
    }
  }
  tree(-7.28, 3.25, 1.21, 'camphor');
  tree(7.40, 4.45, 1.10, 'willow');
  tree(-9.5, 10.8, 1.24, 'camphor');
  tree(9.9, 13.7, 1.51, 'camphor');
  tree(6.94, -5.45, 1.04, 'willow');
  tree(-4.20, -13.62, .78, 'maple');
  tree(-8.7, -14.7, 1.30, 'camphor');
  tree(7.4, -17.5, 1.02, 'camphor');
  // 远处用同一套树形放低密度，打散墙后山脚整齐的轮廓。
  for (let i = 0; i < 17; i++) {
    const a = i * TAU / 17 + (rand() - .5) * .16;
    const x = Math.cos(a) * (21 + 9 * rand()), z = -5 + Math.sin(a) * (24 + rand() * 6);
    // 草甸背后留出随行镜头的空间，山脚留出能看见远岚的空隙。
    if (Math.abs(x) < 8 && (z > 8 || z < -24)) continue;
    tree(x,z,.87 + rand() * .82,'camphor',true);
  }

  function bambooBed(cx, cz, rx, rz, count) {
    for (let i = 0; i < count; i++) {
      const a = rand() * TAU, r = Math.sqrt(rand());
      const x = cx + Math.cos(a) * r * rx, z = cz + Math.sin(a) * r * rz, y = terrain(x,z);
      const height = 2.4 + 2.8 * rand(), radius = .023 + rand() * .024;
      const lx = (rand() - .4) * .75, lz = (rand() - .5) * .70;
      const at = (t) => [x + lx * t * t, y + height * t, z + lz * t * t];
      const green = mixInk('#4b7058','#81946a',rand());
      bamboo.tube([at(0),at(.35),at(.7),at(1)], [radius,radius*.88,radius*.70,radius*.25], green, 7);
      const segments = 10;
      for (let j = 1; j < segments; j++) {
        const t = j / segments;
        bamboo.tube([at(t-.003),at(t+.004)], radius * (1.13 - .52 * t), '#9ca67a', 7);
        if (j < 5 || (j % 2 && rand() < .45)) continue;
        const base = at(t), angle = a + j * 2.40, width = (.38 + rand() * .38) * (1.45 - t);
        const tip = [base[0] + Math.cos(angle)*width,base[1] + .16,base[2] + Math.sin(angle)*width];
        twigs.rod(base,tip,.008,green,4);
        for (let k=0;k<9;k++) {
          const u = .20 + .78 * k/8, turn = angle + (k%2 ? .75 : -.75) + (rand()-.5)*.5;
          const p = base.map((v,n)=>T.MathUtils.lerp(v,tip[n],u));
          const span = .17 + rand()*.23;
          lance(leaves,p,[p[0]+Math.cos(turn)*span,p[1]-.07-rand()*.12,p[2]+Math.sin(turn)*span],
            .026 + rand()*.019, turn+1.57, mixInk('#49795f','#9daf76',rand()*.83));
        }
      }
    }
  }
  bambooBed(3.80,-3.72,1.37,.73,32);
  bambooBed(-8.45,-6.86,.84,2.52,34);
  bambooBed(-3.53,-17.54,1.58,.68,23);
  bambooBed(9.20,-15.14,.80,1.42,22);
  bambooBed(-8.6,0.38,1.46,.67,21);

  obstacles.push(wood.mesh(scene,'香樟与垂柳的枝干',grainMaterial('tree-bark')));
  twigs.mesh(scene,'柔枝',matte(),false,true);
  bamboo.mesh(scene,'斑竹与竹节',matte());
  const leafMat = new T.MeshLambertMaterial({vertexColors:true, side:T.DoubleSide});
  leafMat.onBeforeCompile = (shader) => {
    shader.uniforms.sway = time;
    shader.vertexShader = 'uniform float sway;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      transformed.x += .018 * sin(position.y * 2.2 + position.z * .66 + sway * 1.18);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal *= faceDirection;');
  };
  leaves.mesh(scene,'柳丝与竹叶',leafMat,false,true);

  const map = leafySprig(), sheet = new T.PlaneGeometry(1,1);
  const leafMaterial = new T.MeshLambertMaterial({map, alphaTest:.32, side:T.DoubleSide});
  leafMaterial.alphaToCoverage = true;
  leafMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal = normalize(normal*.36 + mat3(viewMatrix)*vec3(0.,.86,0.));');
  };
  const foliage = new T.InstancedMesh(sheet,leafMaterial,crowns.length);
  const basis = new T.Object3D(), pigment = new T.Color();
  crowns.forEach(([x,y,z,angle,tilt,bank,size,tone],i) => {
    basis.position.set(x,y,z);
    basis.rotation.set(tilt,angle,bank,'YXZ');
    basis.scale.set(size,size*.80,size);
    basis.updateMatrix();
    foliage.setMatrixAt(i,basis.matrix);
    foliage.setColorAt(i,pigment.fromArray(tone));
  });
  foliage.name = '层叠的叶冠';
  foliage.castShadow = foliage.receiveShadow = true;
  foliage.computeBoundingSphere();
  scene.add(foliage);
}
