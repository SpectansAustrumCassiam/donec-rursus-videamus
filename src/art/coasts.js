import * as T from 'three';
import { addAtmosphere, crimsonLight, islandLight, makeNoise } from './coast-atmosphere.js';
import {
  addReefFoam, addRocks, addTerrain, beachDistance, beachGround, beachShader, constrainLand,
  islandDistance, islandGround, islandShader,
} from './coast-land.js';
import { addGrass, addWood } from './coast-growth.js';
import { addCrimsonSand } from './crimson-sand.js';
import { addCrimsonSeaSky } from './crimson-sea-sky.js';

function seabirds(scene, beach) {
  const geometry = new T.BufferGeometry();
  const points = [], faces = [];
  // 两翼在腕部上扬，翼尖后掠。小鸟掠过远处海面，给地平线留下尺度。
  for (const side of [-1, 1]) {
    const offset = points.length / 3;
    for (const [s, y, z] of [[0,0,-0.11],[0,0,0.13],[0.30,0.14,-0.09],[0.32,0.13,0.07],
      [0.55,0.18,0.02],[0.54,0.17,0.13],[0.89,0.035,0.24]]) points.push(side * s, y, z);
    for (const n of [0,1,2,2,1,3,2,3,4,4,3,5,4,5,6]) faces.push(offset + n);
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geometry.setIndex(faces);
  const material = new T.MeshBasicMaterial({ color: beach ? '#77647b' : '#737985', side: T.DoubleSide });
  const birds = (beach ? [[-7,4.1,-41,0.82],[0,4.6,-50,0.67]] :
    [[-6.4,4.5,-44,0.80],[-3.9,5.0,-49,0.65],[-10.8,4.85,-51,0.70]]).map(([x, y, z, size], i) => {
    const bird = new T.Mesh(geometry, material);
    bird.name = '远处滑翔的海鸟'; bird.scale.setScalar(size); scene.add(bird);
    return { bird, x, y, z, phase: i * 1.35 };
  });
  return (t) => {
    for (const { bird, x, y, z, phase } of birds) {
      bird.position.set(x + Math.sin(t * 0.075 + phase * 0.22) * 6.1,
        y + Math.sin(t * 0.32 + phase) * 0.36, z + Math.cos(t * 0.09 + phase) * 1.9);
      bird.rotation.set(0.05 * Math.cos(t * 0.65 + phase), 0.44 * Math.cos(t * 0.075 + phase * 0.22),
        0.18 * Math.sin(t * 0.39 + phase));
    }
  };
}

function build(scene, beach) {
  const clock = { value: 0 };
  const theme = beach ? crimsonLight : islandLight;
  const ground = beach ? beachGround : islandGround;
  const distance = beach ? beachDistance : islandDistance;
  const noise = makeNoise();
  const sea = addAtmosphere(scene, theme, noise, clock, beach ? beachShader : islandShader, beach);
  addReefFoam(scene, beach, distance, noise, clock, theme.colors[9]);
  const terrain = addTerrain(scene, beach, ground, distance, noise, clock, theme);
  const solids = [];
  const rocks = addRocks(scene, beach, ground, distance, noise, solids);
  addGrass(scene, beach, ground, distance, clock);
  const wood = addWood(scene, beach, ground, noise, clock, solids);
  const moveBirds = seabirds(scene, beach);
  moveBirds(0);
  return {
    ground, sea, terrain, obstacles: [rocks, wood],
    constrain(position) {
      constrainLand(position, beach, solids);
    },
    update(delta) {
      clock.value += delta;
      moveBirds(clock.value);
    },
  };
}

export const buildIslandCoast = (scene) => build(scene, false);

export function buildCrimsonCoast(scene, { highMoon = false } = {}) {
  const clock = { value: 0 };
  const noise = makeNoise();
  const ground = beachGround, distance = beachDistance;
  const solids = [];
  const rocks = addRocks(scene, true, ground, distance, noise, solids);
  const { sea, look } = addCrimsonSeaSky(scene, { noise, clock, rocks, highMoon });
  const terrain = addCrimsonSand(scene, { ground, distance, noise, clock, sun: look.sun });

  return {
    ground, sea, terrain, look, obstacles: [rocks],
    constrain(position) {
      constrainLand(position, true, solids);
    },
    update(delta) {
      clock.value += delta;
    },
  };
}
