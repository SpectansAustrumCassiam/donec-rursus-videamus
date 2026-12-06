import { createGardenEatAnimation, GARDEN_EAT_DURATION } from './garden-fox-eat.js';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeScene } from '../act-manager.js';
import { steerFox } from './fox-steering.js';
import { GardenBatch, grainMaterial, ink, mixInk, randomSource } from './garden-geometry.js';
import { createKongshuiMist } from './kongshui-mist.js';
import { createKongshuiThrone } from './kongshui-throne.js';
import { createBranchPortal, returnToKongshui } from './cup-branch-end.js';
import { createAsyncLoad, fetchGltf, prepareModels } from './source-gltf.js';
import { recordTiming } from '../perf-timing.js';

export const GARDEN_EXIT_X = 9;
export const GARDEN_EXIT_Z = -50;

const PATH_X = GARDEN_EXIT_X;
const NEAR_BANK = -65;
const FAR_BANK = -75;
const WATER_Y = -.44;
const DECK_START = NEAR_BANK + .65;
const DECK_END = FAR_BANK - .65;
const DECK_LENGTH = DECK_START - DECK_END;
const DECK_HALF_WIDTH = 1.22;
const THRONE = new T.Vector3(PATH_X, 0, -90);
const THRONE_STATUS_RANGE = 10.5;
const BOX = new T.Vector3(7.62, .008, -63.87);

const clamp01 = x => T.MathUtils.clamp(x, 0, 1);
const archHeight = t => t <= 0 || t >= 1 ? 0 : .95 * Math.sin(Math.PI * t) ** 2;
const deckRatio = z => (DECK_START - z) / DECK_LENGTH;
const onDeck = (x, z) => Math.abs(x - PATH_X) <= DECK_HALF_WIDTH && z <= DECK_START && z >= DECK_END;
const shortestAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Both the rendered deck and the fox's feet use archHeight. No collision surface is
// enabled until the far end of the bridge has reached its bank.
export function createGardenRiverWalk(isReady) {
  function ground(x, z) {
    return isReady() && onDeck(x, z) ? archHeight(deckRatio(z)) : 0;
  }

  function allowed(x, z, heading) {
    const throughGate = Math.abs(x - PATH_X) < 1.05;
    if (Math.abs(z - GARDEN_EXIT_Z) < .52 && !throughGate) return false;
    const open = isReady();
    const sx = Math.sin(heading), cz = Math.cos(heading);
    for (const offset of [-.35, 0, .37]) {
      const bx = x + sx * offset, bz = z + cz * offset;
      if (bz < NEAR_BANK + .13 && bz > FAR_BANK - .13 &&
          (!open || Math.abs(bx - PATH_X) > DECK_HALF_WIDTH - .26)) return false;
      if (Math.abs(bx - BOX.x) < .30 && Math.abs(bz - BOX.z) < .22) return false;
    }
    return true;
  }

  function constrain(position, previous, heading = 0) {
    const targetX = T.MathUtils.clamp(position.x, -37, 49);
    const targetZ = T.MathUtils.clamp(position.z, -103.5, GARDEN_EXIT_Z + .4);
    const count = Math.max(1, Math.ceil(Math.hypot(targetX - previous.x, targetZ - previous.z) / .085));
    const dx = (targetX - previous.x) / count, dz = (targetZ - previous.z) / count;
    let x = previous.x, z = previous.z;
    for (let i = 0; i < count; i++) {
      if (allowed(x + dx, z + dz, heading)) { x += dx; z += dz; }
      else if (allowed(x + dx, z, heading)) x += dx;
      else if (allowed(x, z + dz, heading)) z += dz;
    }
    position.x = x;
    position.z = z;
  }

  return { ground, constrain };
}

function buildBanks(scene, stoneMaterial) {
  const profiles = [
    [-48.8, -.014], [-63.9, -.022], [NEAR_BANK, -.11], [-65.36, -.62], [-65.68, -1.26],
    [-74.29, -1.26], [-74.67, -.65], [FAR_BANK, -.11], [-76.11, -.022], [-106, -.026],
  ];
  const earth = new GardenBatch();
  const seed = randomSource(719143);
  for (const [z, y] of profiles) {
    for (let i = 0; i <= 64; i++) {
      const x = -70 + i / 64 * 140;
      const rise = Math.max(0, y + .1) * T.MathUtils.smoothstep(Math.abs(x - PATH_X), 2.3, 16);
      const height = y + rise * (Math.cos(x * .43 + z * .13) * .55 + Math.sin(x * .57) * .30);
      const color = y < -.6 ? '#3b4547' : mixInk('#334445', '#6c786a', .3 + seed() * .43);
      earth.point([x, height, z], color);
    }
  }
  for (let row = 1; row < profiles.length; row++) for (let i = 0; i < 64; i++) {
    const a = (row - 1) * 65 + i, b = a + 1, c = row * 65 + i, d = c + 1;
    earth.indices.push(a, b, d, a, d, c);
  }
  earth.mesh(scene, '园外雨河和两岸草地', grainMaterial('earth'), false, true);

  const paving = new GardenBatch();
  const stepLength = .68;
  for (const [start, end] of [[-49.1, -64.64], [-75.37, -90.7]]) {
    const count = Math.ceil((start - end) / stepLength);
    for (let i = 0; i < count; i++) {
      const z = T.MathUtils.lerp(start, end, (i + .5) / count);
      const seam = (seed() - .5) * .50;
      const width = 1.42 + .10 * Math.sin(z * .37);
      const segment = (start - end) / count - .012;
      paving.box(PATH_X + (-width + seam) * .5, -.026, z, width + seam - .013, .052, segment, ink('#b7b9af', .72 + .23 * seed()));
      paving.box(PATH_X + (width + seam) * .5, -.026, z, width - seam - .013, .052, segment, ink('#b7b9af', .72 + .23 * seed()));
    }
  }
  const path = paving.mesh(scene, '园外青石小径', stoneMaterial ?? grainMaterial('stone'), false, true);
  const vertices = path.geometry.attributes.position;
  const uv = new Float32Array(vertices.count * 2);
  for (let i = 0; i < vertices.count; i++) {
    uv[i * 2] = vertices.getX(i) * .78;
    uv[i * 2 + 1] = -vertices.getZ(i) * .78;
  }
  path.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
}

const spectrum = [0xd64a73, 0xee8462, 0xf5cf76, 0x9fd99b, 0x7ddcdc, 0x748fe4, 0xd391ef].map(x => new T.Color(x));
const mistSpectrum = [0x8e7ea6, 0x7b87a4, 0x7faab5, 0x97af9e, 0xcbbe92, 0xc19c81, 0xb07677]
  .map(hex => new T.Color(hex));

const rainbowVertex = /* glsl */ `
  varying vec2 vUV;
  varying vec2 vMistPosition;
  void main() {
    vUV = uv;
    vMistPosition = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const rainbowFragment = /* glsl */ `
  varying vec2 vUV;
  varying vec2 vMistPosition;
  uniform float clock, reveal, strength, forming;
  uniform vec3 bands[7];
  vec3 rainbow(float x) {
    x = clamp(x, 0., 1.) * 6.;
    vec3 shade = bands[0];
    for (int i = 1; i < 7; i++) shade = mix(shade, bands[i], smoothstep(float(i)-1., float(i),x));
    return shade;
  }
  void main() {
    float arrival = mix(1., smoothstep(0., .075, reveal - vUV.y), forming);
    float radius = abs(vUV.x * 2. - 1.);
    float feather = 1. - smoothstep(.78, 1., radius);
    feather *= smoothstep(0., .05, vUV.y) * (1. - smoothstep(.95, 1., vUV.y));
    if (arrival * feather < .001) discard;

    // As in a primary bow, violet is on the inside and red on the outside.
    // The light spills into the centre of the route through cool, drifting mist.
    vec3 band = rainbow(radius / .9);
    vec2 p = vMistPosition;
    float density = .88 + .12 * sin(p.y * .85 + p.x * .4 - clock * .43)
      * sin(p.x * 1.6 + p.y * 1.1 + clock * .26);
    float visibleBand = smoothstep(.06, .56, radius);
    vec3 mist = vec3(.30, .36, .42);
    vec3 scattering = mix(mist, band, .63 + .37 * visibleBand);
    float alpha = strength * feather * arrival * density * mix(.31, .53, visibleBand);
    gl_FragColor = vec4(scattering, alpha);
  }
`;

function rainbowMaterial() {
  return new T.ShaderMaterial({ vertexShader: rainbowVertex, fragmentShader: rainbowFragment,
    uniforms: { reveal:{ value:0 }, strength:{ value:1 }, forming:{ value:0 }, clock:{ value:0 }, bands:{value:mistSpectrum} },
    transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false });
}

function ribbon(sample, steps, bands) {
  const vertices = [], indices = [], uv = [];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= bands; j++) {
    const along = i / steps, across = j / bands;
    vertices.push(...sample(along, across));
    uv.push(across, along);
    if (i === 0 || j === 0) continue;
    const tail = i * (bands + 1) + j;
    indices.push(tail-bands-2,tail-bands-1,tail,tail-bands-2,tail,tail-1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildRainbow(scene, reducedMotion) {
  const material = rainbowMaterial();
  const deck = new T.Mesh(ribbon((t,u) => [PATH_X + (u*2-1)*DECK_HALF_WIDTH, archHeight(t), DECK_START-DECK_LENGTH*t], 96, 14), material);
  deck.name = '雨河·彩虹桥';
  // Water composites at order 10. Draw mist over the river while letting the
  // river depth reject the ribbon if an opaque surface is genuinely in front.
  deck.renderOrder = 11;
  deck.visible = false;
  scene.add(deck);
  const beamMaterial = rainbowMaterial();
  const beam = new T.Mesh(ribbon((t,u) => {
    const side = u*2-1;
    if (t < .22) {
      const s = t/.22;
      return [T.MathUtils.lerp(BOX.x, PATH_X, s) + side * (.07 + .39 * s), .15 + Math.sin(s * Math.PI) * .52,
        T.MathUtils.lerp(BOX.z, DECK_START, s)];
    }
    const s = (t-.22)/.78;
    return [PATH_X + side * (.46 + s * .74), archHeight(s) + .15 + side * side * .08, DECK_START-DECK_LENGTH*s];
  }, 115, 16), beamMaterial);
  beam.name = '工具箱射出的彩虹光';
  beam.renderOrder = 12;
  beam.visible = false;
  scene.add(beam);
  const glow = new T.PointLight('#e5e6f2', 0, 1.15, 1.4);
  glow.position.copy(BOX).y = .165;
  scene.add(glow);

  return {
    update(clock, opening, fraction) {
      const building = opening > .15 && fraction < 1;
      const deckGrowth = fraction * fraction * (3 - 2 * fraction);
      beam.visible = building;
      deck.visible = fraction > 0;
      material.uniforms.reveal.value = deckGrowth;
      material.uniforms.forming.value = Number(building);
      material.uniforms.clock.value = reducedMotion ? 0 : clock;
      beamMaterial.uniforms.reveal.value = Math.min(1, .08 + fraction * 1.14);
      beamMaterial.uniforms.strength.value = (reducedMotion ? .55 : .85) * (1 - T.MathUtils.smoothstep(fraction, .79, 1));
      beamMaterial.uniforms.forming.value = 1;
      beamMaterial.uniforms.clock.value = reducedMotion ? 0 : clock;
      glow.intensity = building ? .28 * (1 - T.MathUtils.smoothstep(fraction, .83, 1)) : 0;
    },
  };
}

function bridgeStars(scene, reducedMotion) {
  const count = reducedMotion ? 5 : 10;
  const trail = reducedMotion ? 4 : 8;
  const geometry = new T.BufferGeometry();
  const xyz = new Float32Array(count * trail * 3);
  const rgb = new Float32Array(xyz.length);
  const power = new Float32Array(count * trail);
  const size = new Float32Array(power.length);
  for (let i = 0; i < count; i++) for (let k = 0; k < trail; k++) {
    const j = i * trail + k;
    spectrum[(i + 2) % 7].toArray(rgb, j * 3);
    size[j] = (k ? 6 : 11) * (1 - .59 * k / trail);
  }
  geometry.setAttribute('position', new T.BufferAttribute(xyz, 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('shade', new T.BufferAttribute(rgb, 3));
  geometry.setAttribute('strength', new T.BufferAttribute(power, 1).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('size', new T.BufferAttribute(size, 1));
  const material = new T.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float strength, size;
      attribute vec3 shade;
      varying vec4 energy;
      void main() {
        vec4 v = modelViewMatrix * vec4(position,1.);
        energy = vec4(shade,strength);
        gl_Position = projectionMatrix * v;
        gl_PointSize = clamp(size * 4.5 / max(1., -v.z), 1., 14.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec4 energy;
      void main() {
        vec2 p = gl_PointCoord - .5;
        float r = dot(p,p);
        float shine = exp(-r*18.)*(.58 + .35*exp(-abs(p.x*p.y)*165.));
        gl_FragColor = vec4(energy.rgb * shine, energy.a * shine * (1.-smoothstep(.12,.25,r)));
      }
    `,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
  });
  const mesh = new T.Points(geometry, material);
  mesh.name = '彩虹桥小星星';
  mesh.frustumCulled = false;
  mesh.renderOrder = 13;
  mesh.visible = false;
  scene.add(mesh);
  const center = new T.Vector3();
  let opacity = 0, leaving = 0;
  return (dt, clock, position, walking) => {
    if (walking) { center.copy(position); leaving = 0; }
    else leaving += dt;
    opacity = T.MathUtils.damp(opacity, Number(walking), walking ? 4 : 2.15, dt);
    mesh.visible = opacity > .016;
    if (!mesh.visible) return;
    for (let i = 0; i < count; i++) for (let k = 0; k < trail; k++) {
      const index = i * trail + k, at = index * 3;
      const angle = i * 2.39996 + clock * (reducedMotion ? .48 : .81) - k * .092;
      const radius = .52 + i % 4 * .095 + leaving * .47;
      xyz[at] = center.x + Math.cos(angle) * radius;
      xyz[at + 1] = center.y + .36 + .21 * Math.cos(angle * 1.9 + i) + leaving * .21;
      xyz[at + 2] = center.z + Math.sin(angle) * radius;
      power[index] = opacity * (.86-.72 * k/trail);
    }
    geometry.attributes.position.needsUpdate = geometry.attributes.strength.needsUpdate = true;
  };
}

export function createGardenExit(scene, context, { cameraObstacles, createWater, stoneMaterial }) {
  const { player, hud, renderer, reducedMotion, cupJourney, goTo } = context;
  buildBanks(scene, stoneMaterial);
  const river = createWater(scene, { reducedMotion, flow: true, pond: {
    outline: [[-70, FAR_BANK], [70, FAR_BANK], [70, NEAR_BANK], [-70, NEAR_BANK]],
    contains: (x,z) => Math.abs(x) <= 70 && z >= FAR_BANK && z <= NEAR_BANK,
    waterY: WATER_Y,
  } });
  const rainbow = buildRainbow(scene, reducedMotion);
  const updateStars = bridgeStars(scene, reducedMotion);
  const mist = createKongshuiMist(scene, { center: THRONE, royal: true });
  let clock = 0, opened = false, disposed = false, showingThroneLoading = false;
  let boxPhase = null, meal = null, lid, closed, fullyOpen;
  const travel = createGardenRiverWalk(() => opened);
  const eating = createGardenEatAnimation(reducedMotion);

  function lockControl() {
    player.enabled = false;
    player.clearInput();
    hud.setInteraction(null);
  }

  const portal = cupJourney.isFinalAt('purple', 'garden')
    ? createBranchPortal(scene, context, { x:THRONE.x, y:travel.ground(THRONE.x, THRONE.z), z:THRONE.z })
    : null;
  const returnTarget = cupJourney.canReturnAt('purple', 'garden')
    ? returnToKongshui(PATH_X, 0, THRONE.z - 2.8, goTo) : null;
  const throne = portal ? null : createKongshuiThrone(scene, {
    center: THRONE, player, eatenCups: new Set(cupJourney.eatenCups), isBusy: () => Boolean(boxPhase || meal),
    onStartEat(entry) {
      if (!throne.isReady() || !entry.loaded) return;
      const waypoints = [];
      const { x,z } = player.position;
      if (z > throne.getStairFrontZ() || Math.abs(x-THRONE.x) > .22) {
        waypoints.push([THRONE.x, Math.max(z, throne.getStairFrontZ()+.19)]);
        waypoints.push([THRONE.x, throne.getStairFrontZ()+.18]);
      }
      if (z > throne.getTopLandingZ()) waypoints.push([THRONE.x, throne.getTopLandingZ()]);
      waypoints.push([entry.standPos.x, entry.standPos.z]);
      meal = { phase:'walk', time:0, entry, waypoints, index:0 };
      lockControl();
    },
  });

  function shaded(model) {
    model.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = o.receiveShadow = true;
      for (const mapped of [o.material].flat()) mapped.flatShading = false;
    });
  }
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const loadState = createAsyncLoad(async ({ isRetry, isCancelled }) => {
    const results = await Promise.allSettled([
      fetchGltf({ original: 'chinese moon gate 3d model.glb', label: '园外拱门' }, { refresh: isRetry, loader: new GLTFLoader() }),
      fetchGltf({ original: '工具箱.glb', label: '工具箱' }, { refresh: isRetry, loader: new GLTFLoader() }),
      fetchGltf({ original: 'rock_moss_set_02.glb', label: '河岸礁石' }, { refresh: isRetry, loader: new GLTFLoader() }),
    ]);
    const failed = results.find(r => r.status === 'rejected');
    const loaded = results.filter(r => r.status === 'fulfilled').map(r => r.value.scene);
    if (disposed || isCancelled() || failed) {
      for (const object of loaded) disposeScene(object);
      if (failed && !disposed && !isCancelled()) throw failed.reason;
      return;
    }
    const [gate, box, stones] = loaded;
    const clip = results[1].value.animations.find(a => a.name === 'Open_Close_Lid');
    const lidNode = box.getObjectByName('LidPivot');
    const track = clip?.tracks.find(t => t.name === 'LidPivot.quaternion');
    if (!lidNode || !track) throw new Error('原版工具箱缺少 LidPivot 开盖动作。');
    closed = lidNode.quaternion.clone();
    fullyOpen = closed.clone();
    const candidate = closed.clone();
    for (let i = 0; i < track.values.length; i += 4) {
      candidate.fromArray(track.values, i);
      if (closed.angleTo(candidate) > closed.angleTo(fullyOpen)) fullyOpen.copy(candidate);
    }
    lid = lidNode;
    gate.name = '园外拱门';
    gate.position.set(PATH_X, -.085, GARDEN_EXIT_Z);
    gate.scale.set(10, 5.6, 5);
    scene.add(gate);
    shaded(gate);
    gate.traverse(o => { if (o.isMesh) cameraObstacles.push(o); });
    box.name = '园丁工具箱';
    box.position.copy(BOX);
    box.rotation.y = .30;
    box.scale.setScalar(1.75);
    shaded(box);
    scene.add(box);

    const rockMeshes = stones.children.filter(node => node.isMesh);
    const random = randomSource(159733);
    for (let i = 0; i < 42; i++) {
      const side = i%2 ? -1 : 1;
      const x = PATH_X + side*(1.7 + Math.floor(i/2)*2.41 + random()*.73);
      const z = (i%4 < 2 ? NEAR_BANK : FAR_BANK) + .29 * Math.sin(i*1.44);
      const rock = rockMeshes[i%rockMeshes.length].clone();
      const bounds = new T.Box3().setFromObject(rock);
      const center = bounds.getCenter(new T.Vector3());
      const size = .48 + .67 * random();
      rock.position.sub(new T.Vector3(center.x,bounds.min.y,center.z));
      const holder = new T.Group();
      holder.position.set(x,-.38,z);
      holder.rotation.y = random()*Math.PI;
      holder.scale.setScalar(size);
      holder.add(rock);
      shaded(holder);
      scene.add(holder);
    }
    resolveReady();
  }, { label: '园林出口' });

  const openBox = {
    label:'打开',
    anchor:BOX.clone(),
    focus:BOX.clone().add(new T.Vector3(0,.21,0)),
    blockers:[],
    available: () => Boolean(lid && !boxPhase && !opened && !meal &&
      Math.hypot(player.position.x-BOX.x, player.position.z-BOX.z) <= 1),
    activate() {
      if (!openBox.available()) return;
      const from = player.actor.rotation.y;
      const heading = Math.atan2(player.position.x-BOX.x, player.position.z-BOX.z);
      boxPhase = { time:0, from, rotation:shortestAngle(heading - from), startedAt: performance.now() };
      lockControl();
    },
  };

  function ground(x,z) { return Math.max(travel.ground(x,z), throne?.groundHeight(x,z) ?? 0); }

  function stepMeal(delta, realStep = delta) {
    meal.time += meal.phase === 'eat' ? realStep : delta;
    let speed = 0, eatPose = null;
    const { entry } = meal;
    if (meal.phase === 'walk') {
      const [x,z] = meal.waypoints[meal.index];
      const dx = x-player.position.x, dz = z-player.position.z;
      const distance = Math.hypot(dx,dz);
      if (distance < .015) {
        player.position.x = x;
        player.position.z = z;
        if (++meal.index === meal.waypoints.length) {
          eating.prepare(entry, player.position, player.actor);
          meal.phase = 'eat';
          meal.time = 0;
        }
      } else {
        speed = throne.isOnStairs(player.position) ? .50 : player.walkSpeed * .72;
        player.actor.rotation.y = steerFox(player.actor.rotation.y, Math.atan2(-dx,-dz),delta);
        const step = Math.min(distance,speed*delta);
        player.position.x += dx/distance * step;
        player.position.z += dz/distance * step;
      }
    } else {
      const desired = Math.atan2(player.position.x-entry.anchor.x,player.position.z-entry.anchor.z);
      player.actor.rotation.y = steerFox(player.actor.rotation.y,desired,delta);
      eatPose = eating.sample(meal.time);
      if (meal.time >= GARDEN_EAT_DURATION) {
        const destination = cupJourney.select(entry.spec.id, 'garden');
        if (destination) throne.finishEatCup(entry.spec.id);
        meal = null;
        eatPose = null;
        if (destination) goTo(destination);
      }
    }
    player.position.y = ground(player.position.x,player.position.z);
    player.actor.position.copy(player.position);
    player.updateCamera(delta);
    return { speed, eatPose };
  }

  return {
    ready,
    load: loadState,
    throneLoads: throne?.loads ?? [],
    throneGpuTask: throne ? {
      label: '龙椅',
      prepare: () => throne.prepareGpu(renderer),
      getError: () => throne.getGpuError(),
      retry: () => throne.retryGpu(),
    } : null,
    ground,
    interactions:[openBox, ...(throne?.interactions ?? []), ...(returnTarget ? [returnTarget] : []),
      ...(portal ? [portal.interaction] : [])],
    get busy() { return Boolean(boxPhase || meal); },
    constrain(position,previous) {
      travel.constrain(position,previous,player.actor?.rotation.y);
      throne?.constrain(position,previous);
      portal?.constrain(position,previous);
    },
    update(delta, active, frameSeconds = delta) {
      const realStep = Math.min(Math.max(frameSeconds, delta), 0.5);
      const boxStep = Math.min(Math.max(frameSeconds, delta), 1.5);
      clock += delta;
      river.update(delta);
      mist.update(delta);
      if (throne) {
        if (active && !boxPhase && !meal) {
          const throneGpuReady = throne.prepareGpu(renderer);
          const distToThrone = Math.hypot(player.position.x - THRONE.x, player.position.z - THRONE.z);
          if (!throneGpuReady && distToThrone <= THRONE_STATUS_RANGE) {
            const modelsReady = prepareModels(hud, throne.loads);
            if (modelsReady) {
              if (throne.getGpuError?.()) {
                console.warn('[garden-exit] throne GPU prepare failed', throne.getGpuError());
                hud.setSceneLoading('加载失败，请重试。', throne.retryGpu);
              } else {
                hud.setSceneLoading('加载中…', null);
              }
            }
            showingThroneLoading = true;
          } else if (showingThroneLoading) {
            hud.setSceneLoading(null);
            showingThroneLoading = false;
          }
        } else if (showingThroneLoading) {
          hud.setSceneLoading(null);
          showingThroneLoading = false;
        }
      }
      if (active && boxPhase) {
        boxPhase.time += boxStep;
        const time = boxPhase.time;
        player.actor.rotation.y = boxPhase.from + boxPhase.rotation*T.MathUtils.smootherstep(time,0,.30);
        const opening = T.MathUtils.smootherstep(time,0,.50);
        lid.quaternion.slerpQuaternions(closed,fullyOpen,opening);
        const fraction = clamp01((time-.5)/4);
        rainbow.update(clock,opening,fraction);
        if (time >= 4.5) {
          recordTiming('sequence', 'garden-toolbox-bridge', performance.now() - boxPhase.startedAt);
          opened = true;
          boxPhase = null;
        }
      } else if (opened) rainbow.update(clock,1,1);
      updateStars(delta,clock,player.position,opened && onDeck(player.position.x,player.position.z));
      if (opened) portal?.update(delta,active);
      if (active && meal) return stepMeal(delta, realStep);
      return null;
    },
    dispose() {
      disposed = true;
      loadState.cancel();
      if (showingThroneLoading) hud.setSceneLoading(null);
      portal?.dispose();
      throne?.dispose();
      river.dispose();
    },
  };
}
