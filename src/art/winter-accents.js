import * as T from 'three';

const TAU = Math.PI * 2;
const up = new T.Vector3(0, 1, 0);
const flatLeaf = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2);
const white = new T.Color('#e6edf0');

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Unequal, pointed lobes and a short stem make the outline readable at ground level.
function makeLeafGeometry() {
  const outline = [
    [-.028, -.52], [-.018, -.34], [-.15, -.37], [-.19, -.34], [-.26, -.21],
    [-.43, -.17], [-.55, -.06], [-.41, .015], [-.46, .065], [-.22, .09],
    [-.31, .20], [-.34, .36], [-.15, .26], [-.13, .19], [-.098, .34],
    [0, .49], [.072, .35], [.10, .19], [.19, .26], [.35, .35],
    [.28, .21], [.23, .092], [.43, .11], [.54, -.05], [.41, -.16],
    [.26, -.20], [.19, -.34], [.16, -.37], [.025, -.34], [.025, -.52],
  ];
  const shape = new T.Shape(outline.map(([x, y]) => new T.Vector2(x, y)));
  const geometry = new T.ShapeGeometry(shape);
  const points = geometry.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i);
    points.setZ(i, .09 * x * x + .068 * y * y);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function makeLeafMesh(count) {
  const geometry = makeLeafGeometry();
  const alpha = new T.InstancedBufferAttribute(new Float32Array(count), 1);
  geometry.setAttribute('winterLeafAlpha', alpha);
  alpha.setUsage(T.DynamicDrawUsage);
  const material = new T.MeshStandardMaterial({
    roughness: .88, side: T.DoubleSide, transparent: true, depthWrite: false,
    forceSinglePass: true, emissive: '#73211d', emissiveIntensity: .12,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float winterLeafAlpha; varying float winterAlpha; varying vec2 leafPoint;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n winterAlpha = winterLeafAlpha; leafPoint = position.xy;');
    shader.fragmentShader = 'varying float winterAlpha; varying vec2 leafPoint;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <alphatest_fragment>', `
        diffuseColor.a *= winterAlpha;
        if (diffuseColor.a < .015) discard;
        #include <alphatest_fragment>
      `)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float fromStem = leafPoint.y + .33;
        float centerVein = 1. - smoothstep(.006, .022, abs(leafPoint.x));
        float otherVeins = 1. - smoothstep(.008, .025, abs(abs(leafPoint.x) - fromStem*.76));
        float light = clamp(.93 + .18*centerVein + .10*otherVeins + .035*sin(leafPoint.y*39.), .89, 1.15);
        diffuseColor.rgb *= light;
      `);
  };
  const mesh = new T.InstancedMesh(geometry, material, count);
  mesh.name = 'Falling and settled maple leaves';
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return { mesh, alpha };
}

function createFallingLeaves(scene, { ground, fox, mapleOrigin, mapleCrown, isOnGround, reducedMotion }) {
  const random = seededRandom(30511);
  const airCount = reducedMotion ? 480 : 624;
  const restCount = reducedMotion ? 1340 : 1840;
  const { mesh, alpha } = makeLeafMesh(airCount + restCount);
  const airborne = Array.from({ length: airCount }, () => ({ position: new T.Vector3(), axis: new T.Vector3() }));
  const resting = Array.from({ length: restCount }, () => ({ position: new T.Vector3(), angle: new T.Quaternion(), spin: new T.Quaternion(), life: 0 }));
  const tint = new T.Color();
  const transform = new T.Object3D();
  const turn = new T.Quaternion();
  const yaw = new T.Quaternion();
  const normal = new T.Vector3();
  const push = new T.Vector2();
  const local = new T.Vector3();
  const chooseColor = () => tint.setHex(0xB8322A).multiplyScalar(.70 + random() * .44);
  scene.add(mesh);

  function plant(leaf, initial = false) {
    const crownPoint = mapleCrown[Math.floor(random() * mapleCrown.length)];
    leaf.x = crownPoint?.x ?? mapleOrigin.x - .7 + (random() - .5) * 6.7;
    leaf.y = crownPoint?.y ?? mapleOrigin.y + 4.6 + random() * 3.0;
    leaf.z = crownPoint?.z ?? mapleOrigin.z - .7 + (random() - .5) * 5.1;
    leaf.size = .08 + random() * .04;
    leaf.phase = random() * TAU;
    leaf.rate = (1.65 + random() * 2.95) * (reducedMotion ? .69 : 1);
    leaf.slip = .20 + random() * .37;
    leaf.fall = .53 + random() * .45;
    leaf.windX = -.19 - random() * .27;
    // Carry leaves over the trail toward the viewer, as well as out over the cliff.
    leaf.windZ = .095 + (random() - .5) * .36;
    leaf.yaw = random() * TAU;
    leaf.axis.set(.32 + random(), .18 + .9 * random(), (random() - .5) * 1.5).normalize();
    const floor = isOnGround(leaf.x, leaf.z) ? ground(leaf.x, leaf.z) : mapleOrigin.y - 7;
    leaf.t = initial ? random() * Math.min(9, Math.max(.15, (leaf.y - floor - .14) / leaf.fall)) : 0;
    leaf.pushX = 0;
    leaf.pushZ = 0;
  }

  function insideFox(x, y, z, pad = 0) {
    local.set(x - fox.position.x, y - fox.position.y, z - fox.position.z);
    if (local.y > .57 + pad || local.y < -.06) return false;
    const cos = Math.cos(fox.rotation.y), sin = Math.sin(fox.rotation.y);
    const across = local.x * cos - local.z * sin;
    const along = local.x * sin + local.z * cos;
    return (across / (.21 + pad)) ** 2 + ((along + .03) / (.58 + pad)) ** 2 < 1;
  }

  function avoidSolid(leaf) {
    const { position: p } = leaf;
    const trunkX = mapleOrigin.x - Math.min(.7, Math.max(0, p.y - mapleOrigin.y) * .18);
    const stemDistance = Math.hypot(p.x - trunkX, p.z - mapleOrigin.z);
    push.set(0, 0);
    if (p.y < mapleOrigin.y + 3.3 && stemDistance < .60) {
      push.set(p.x - trunkX, p.z - mapleOrigin.z).normalize().multiplyScalar(.64 - stemDistance);
      if (push.lengthSq() < .000001) push.set(-.63, 0);
    }
    if (insideFox(p.x, p.y, p.z, .055)) {
      const dx = p.x - fox.position.x, dz = p.z - fox.position.z;
      push.set(dx, dz).normalize().multiplyScalar(.17);
      if (push.lengthSq() < .000001) push.set(-.17, 0);
    }
    p.x += push.x;
    p.z += push.y;
    leaf.pushX += push.x;
    leaf.pushZ += push.y;
  }

  let nextSlot = 0;
  let filledSlots = 0;
  function settle(x, z, heading, spin, size, age = 0) {
    if (!isOnGround(x, z)) return;
    const item = resting[nextSlot];
    const step = .075;
    const y = ground(x, z);
    normal.set(ground(x - step, z) - ground(x + step, z), step * 2,
      ground(x, z - step) - ground(x, z + step)).normalize();
    item.position.set(x, y + .013, z);
    item.angle.setFromUnitVectors(up, normal).multiply(yaw.setFromAxisAngle(up, heading)).multiply(flatLeaf);
    item.spin.copy(spin || item.angle);
    item.life = 10 + random() * 10;
    item.age = age;
    item.size = size;
    mesh.setColorAt(airCount + nextSlot, chooseColor());
    mesh.instanceColor.needsUpdate = true;
    filledSlots = Math.max(filledSlots, nextSlot + 1);
    nextSlot = (nextSlot + 1) % restCount;
  }

  for (let index = 0; index < airCount; index++) {
    plant(airborne[index], true);
    mesh.setColorAt(index, chooseColor());
  }
  mesh.instanceColor.needsUpdate = true;
  // Older leaves sit in the sheltered snow from the first frame.
  for (let i = 0; i < 330; i++) {
    const spread = .35 + random() * .65;
    const x = mapleOrigin.x - 2.3 + (random() - .5) * (8.5 * spread);
    const z = mapleOrigin.z + .6 + (random() - .5) * (9.5 * spread);
    if (Math.hypot(x - mapleOrigin.x, z - mapleOrigin.z) > .47) {
      settle(x, z, random() * TAU, null, .08 + random() * .04, 2 + random() * 10);
    }
  }

  function write(index, position, rotation, size, opacity) {
    transform.position.copy(position);
    transform.quaternion.copy(rotation);
    transform.scale.setScalar(opacity > 0 ? size : 0);
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
    alpha.setX(index, opacity);
  }

  let seededFromModel = false;
  return {
    update(delta, time) {
      if (!seededFromModel && mapleCrown.length) {
        // The model loads asynchronously; after that, every release starts at a real crown sample.
        for (const leaf of airborne) plant(leaf, true);
        seededFromModel = true;
      }
      // The seeded instancing/remixed tumble follows Sakura Fantasy's src/fx/fx.js
      // approach. Flight, collision, and time on the snow are local to this station.
      for (let index = 0; index < airCount; index++) {
        const leaf = airborne[index];
        leaf.t += delta;
        const angle = leaf.phase + leaf.rate * leaf.t;
        const offset = -(leaf.slip / leaf.rate) * (Math.cos(angle) - Math.cos(leaf.phase));
        const gust = .065 * (Math.sin(time * .69 + leaf.phase) - Math.sin(leaf.phase));
        leaf.position.set(
          leaf.x + leaf.windX * leaf.t + offset * Math.cos(leaf.yaw) + leaf.pushX + gust,
          leaf.y - leaf.fall * leaf.t + .036 * Math.sin(angle),
          leaf.z + leaf.windZ * leaf.t + offset * Math.sin(leaf.yaw) + leaf.pushZ,
        );
        avoidSolid(leaf);
        turn.setFromAxisAngle(leaf.axis, angle);
        const p = leaf.position;
        if (isOnGround(p.x, p.z) && p.y <= ground(p.x, p.z) + .023) {
          settle(p.x, p.z, leaf.yaw, turn, leaf.size);
          plant(leaf);
          write(index, p, turn, leaf.size, 0);
          continue;
        }
        if (p.y < mapleOrigin.y - 6.8) {
          plant(leaf);
          write(index, p, turn, leaf.size, 0);
          continue;
        }
        const opacity = T.MathUtils.smoothstep(leaf.t, 0, .20)
          * T.MathUtils.smoothstep(p.y, mapleOrigin.y - 6.8, mapleOrigin.y - 4.0);
        write(index, p, turn, leaf.size, opacity);
      }
      for (let index = 0; index < filledSlots; index++) {
        const item = resting[index];
        if (item.age >= item.life + 1.7 && alpha.getX(index + airCount) === 0) continue;
        item.age = (item.age || 0) + delta;
        const visible = item.age < item.life + 1.7 && !insideFox(item.position.x, item.position.y, item.position.z);
        turn.copy(item.spin).slerp(item.angle, T.MathUtils.smoothstep(item.age, 0, .19));
        write(index + airCount, item.position, turn, item.size, visible ? 1 - T.MathUtils.smoothstep(item.age, item.life, item.life + 1.7) : 0);
      }
      mesh.count = airCount + filledSlots;
      mesh.instanceMatrix.needsUpdate = true;
      alpha.needsUpdate = true;
    },
  };
}

function createFoxSnow(scene, { ground, fox, isOnGround, reducedMotion }) {
  const random = seededRandom(4051);
  const limit = 73;
  const flung = Array.from({ length: 44 }, () => ({
    position: new T.Vector3(), velocity: new T.Vector3(), life: 0, age: 0,
  }));
  const material = new T.MeshStandardMaterial({
    color: white, roughness: .97,
  });
  const mesh = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), material, limit + flung.length);
  mesh.frustumCulled = false;
  mesh.name = 'Fox fur surface snow and shed clumps';
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.count = 0;
  scene.add(mesh);
  const transform = new T.Object3D();
  const p = new T.Vector3(), head = new T.Vector3(), lastPosition = new T.Vector3();
  const inverse = new T.Matrix4(), matrix = new T.Matrix4();
  let surface, anchors;
  // A light dusting is already there when the fox enters the scene.
  let load = .34, cursor = 0, shown = 0;
  let tracking = false;

  function initialize() {
    const skin = fox.getObjectByProperty('isSkinnedMesh', true);
    const crown = fox.getObjectByName('tripoHead_2');
    if (!skin || !crown) return false;
    fox.updateMatrixWorld(true);
    inverse.copy(fox.matrixWorld).invert();
    matrix.multiplyMatrices(inverse, skin.matrixWorld);
    head.setFromMatrixPosition(crown.matrixWorld).applyMatrix4(inverse);
    const bins = new Map();
    const positions = skin.geometry.attributes.position;
    for (let i = 0; i < positions.count; i += 2) {
      skin.getVertexPosition(i, p).applyMatrix4(matrix);
      const { x, y, z } = p;
      const onCrown = Math.abs(x - head.x) < .032 && z < head.z + .039 && z > head.z - .023
        && y > head.y + .012 && y < head.y + .123;
      const onBack = Math.abs(x) < .092 && z >= -.195 && z < .20 && y > .29 && y < head.y + .028;
      if (!onCrown && !onBack) continue;
      const key = (onCrown ? 'c' : 'b') + Math.floor(x / .018) + ':' + Math.floor(z / .020);
      const old = bins.get(key);
      if (!old || old.y < y) bins.set(key, { i, y, order: random(), size: .0025 + .0035 * random() });
    }
    if (!bins.size) return false;
    anchors = Array.from(bins.values()).sort((a, b) => a.order - b.order).slice(0, limit);
    surface = skin;
    return true;
  }

  function spot(anchor) {
    return surface.getVertexPosition(anchor.i, p).applyMatrix4(surface.matrixWorld);
  }

  function shed(anchor) {
    const chunk = flung[cursor];
    cursor = (cursor + 1) % flung.length;
    spot(anchor);
    chunk.position.set(p.x, p.y + .005, p.z);
    const side = (random() < .5 ? -1 : 1) * (.24 + random() * .36);
    chunk.velocity.set(Math.cos(fox.rotation.y) * side, .11 + random() * .12, -Math.sin(fox.rotation.y) * side + .17);
    chunk.life = .72 + random() * .39;
    chunk.age = 0;
    chunk.size = .004 + random() * .005;
  }

  function write(index, position, radius, height) {
    transform.position.copy(position);
    transform.scale.set(radius, height, radius * .94);
    transform.rotation.set(.14, index * .683, .25);
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
  }

  return {
    update(delta, speed) {
      if (!surface && !initialize()) return;
      const planarDistance = tracking ? Math.hypot(fox.position.x - lastPosition.x, fox.position.z - lastPosition.z) : 0;
      lastPosition.copy(fox.position);
      tracking = true;
      const moving = speed > .12 || planarDistance > .12 * delta;
      const factor = reducedMotion ? .72 : 1;
      load = T.MathUtils.clamp(load + delta * (moving ? -.53 * factor : 1 / 30), .018, 1);
      const target = Math.floor(anchors.length * load);

      for (let i = target; i < shown; i++) {
        if (moving && (i % 2 === 0 || !reducedMotion)) shed(anchors[i]);
      }
      shown = target;
      let drawCount = 0;
      for (let i = 0; i < target; i++) {
        const anchor = anchors[i];
        spot(anchor);
        p.y += .0017;
        write(drawCount++, p, anchor.size, anchor.size * .35);
      }
      for (const chunk of flung) {
        if (chunk.age >= chunk.life) continue;
        chunk.age += delta;
        chunk.velocity.y -= 3.4 * delta;
        chunk.position.addScaledVector(chunk.velocity, delta);
        const { x, z } = chunk.position;
        if (isOnGround(x, z)) {
          const floor = ground(x, z) + chunk.size * .32;
          if (chunk.position.y < floor) {
            chunk.position.y = floor;
            chunk.velocity.multiplyScalar(.64);
            chunk.velocity.y = 0;
          }
        }
        const fade = 1 - T.MathUtils.smoothstep(chunk.age, .41, chunk.life);
        write(drawCount++, chunk.position, chunk.size * fade, .51 * chunk.size * fade);
      }
      mesh.count = drawCount;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function createWinterAccents(scene, { ground, fox, mapleOrigin, mapleCrown = [], isOnGround = () => true, reducedMotion = false }) {
  const leaves = createFallingLeaves(scene, { ground, fox, mapleOrigin, mapleCrown, isOnGround, reducedMotion });
  const snow = createFoxSnow(scene, { ground, fox, isOnGround, reducedMotion });
  let time = 0;
  return {
    update(delta, speed) {
      time += delta;
      leaves.update(delta, time);
      snow.update(delta, speed);
    },
  };
}
