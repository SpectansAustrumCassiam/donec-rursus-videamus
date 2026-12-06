import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { seeded } from './coast-atmosphere.js';
import { addSongDoorRelief } from './song-door-relief.js';

const SONG_DOOR_WIDTH = .90;
export const SONG_DOOR_HEIGHT = 2.20;
const SONG_DOOR_DEPTH = .08;
export const SONG_OPENING_HALF_WIDTH = .456;
export const SONG_DOOR_FRAME_HALF_WIDTH = .581;
export const SONG_OPENING_BOTTOM = .018;
export const SONG_OPENING_TOP = SONG_DOOR_HEIGHT + SONG_OPENING_BOTTOM + .012;
const front = SONG_DOOR_DEPTH / 2;

function mesh(parent, geometry, material, name) {
  const result = new T.Mesh(geometry, material);
  result.name = name;
  result.castShadow = true;
  result.receiveShadow = true;
  parent.add(result);
  return result;
}

function box(parent, material, size, position, name, bevel = .003, grain) {
  const geometry = new RoundedBoxGeometry(...size, 2, bevel);
  if (grain) {
    const uv = geometry.attributes.uv;
    const across = grain === 'across';
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const variation = position[0] * .39 + position[1] * .14;
      uv.setXY(i, (across ? v : u) * .83 + variation, (across ? u : v) * .94 + variation * .3);
    }
  }
  const result = mesh(parent, geometry, material, name);
  result.position.set(...position);
  return result;
}

function grainTexture() {
  const width = 160, height = 288;
  const pixels = new Uint8Array(width * height * 4);
  const hash = (x, y) => {
    let value = Math.imul(x + 181, 1640531513) ^ Math.imul(y + 463, 1656679169);
    value = Math.imul(value ^ (value >>> 16), 2246822507);
    return ((value ^ (value >>> 13)) >>> 0) / 4294967295;
  };
  const noise = (x, y) => {
    const j = Math.floor(x), k = Math.floor(y);
    const fx = T.MathUtils.smoothstep(x - j, 0, 1);
    const fy = T.MathUtils.smoothstep(y - k, 0, 1);
    return T.MathUtils.lerp(
      T.MathUtils.lerp(hash(j,k), hash(j + 1,k), fx),
      T.MathUtils.lerp(hash(j,k + 1), hash(j + 1,k + 1), fx), fy);
  };
  for (let j = 0; j < height; ++j) {
    for (let i = 0; i < width; ++i) {
      const y = j / height;
      let x = i / width;
      const warp = noise(x * 5, y * 3.2);
      const bend = Math.exp(-(((x - .36) * 5.8) ** 2 + ((y - .63) * 20) ** 2));
      x += warp * .09 + bend * .07;
      const lines = noise(x * 130 + y * 2.8, y * 4);
      const veins = noise(x * 34, y * 2.8);
      const splits = T.MathUtils.smoothstep(noise(x * 217, y * 7.1), .71, .95);
      const shade = 246 - (24 * (1 - lines) + 12 * (1 - veins) + splits * 13 + 13 * bend);
      const p = (j * width + i) * 4;
      pixels[p] = shade + 8;
      pixels[p + 1] = shade + 6;
      pixels[p + 2] = shade + 3;
      pixels[p + 3] = 255;
    }
  }
  const result = new T.DataTexture(pixels, width, height);
  result.colorSpace = T.SRGBColorSpace;
  result.wrapS = result.wrapT = T.RepeatWrapping;
  result.generateMipmaps = true;
  result.minFilter = T.LinearMipmapLinearFilter;
  result.magFilter = T.LinearFilter;
  result.anisotropy = 4;
  result.needsUpdate = true;
  return result;
}

function addWoodwork(root, leaf) {
  const grain = grainTexture();
  const wood = new T.MeshStandardMaterial({ color: '#efd2ae', roughness: .90 });
  const relief = new T.MeshStandardMaterial({ color: '#edcdaa', roughness: .90 });
  const timber = wood.clone();
  timber.map = grain;
  timber.bumpMap = grain;
  timber.bumpScale = .00058;
  const beam = timber.clone();
  beam.color.set('#dfbf9a');
  const fillet = timber.clone();
  fillet.color.set('#f0d5b4');
  const pegs = new T.MeshStandardMaterial({ color: '#785b41', roughness: .90 });
  const gap = new T.MeshStandardMaterial({ color: '#af8a6a', roughness: .91 });

  const jambOpening = SONG_OPENING_HALF_WIDTH;
  const postWidth = SONG_DOOR_FRAME_HALF_WIDTH - jambOpening;
  const headingHeight = SONG_OPENING_TOP;
  const obstacles = [];
  for (const sign of [-1, 1]) {
    const x = sign * (jambOpening + postWidth / 2);
    obstacles.push(box(root, beam, [postWidth,headingHeight,.137],
      [x,headingHeight / 2,-.013], '门框实木立柱', .006, 'along'));
    box(root, timber, [.027,headingHeight,.017], [x - sign * .024,headingHeight / 2,.061], '门框内侧素线', .003, 'along');
  }
  obstacles.push(box(root, beam, [2 * SONG_DOOR_FRAME_HALF_WIDTH,.126,.161],
    [0,headingHeight + .063,-.013], '平直木门楣', .005, 'across'));
  box(root, timber, [2 * SONG_DOOR_FRAME_HALF_WIDTH,.022,.145],
    [0,headingHeight + .119,.006], '门楣上缘', .0025, 'across');
  box(root, beam, [2 * jambOpening,SONG_OPENING_BOTTOM,.149], [0,SONG_OPENING_BOTTOM / 2,-.008], '实木门槛', .003, 'across');

  const leafHeight = SONG_DOOR_HEIGHT, leafWidth = SONG_DOOR_WIDTH;
  const faceDepth = .005;
  obstacles.push(box(leaf, timber, [leafWidth,leafHeight,SONG_DOOR_DEPTH],
    [leafWidth / 2,leafHeight / 2,0], '浅暖棕实木门板', .003, 'along'));
  // Fine grooves distinguish the narrow planks; the leaf is still a solid slab.
  const seamGeometry = new T.PlaneGeometry(.0011, leafHeight - .019);
  for (const x of [.123,.255,.382,.513,.634,.760]) {
    const seam = mesh(leaf, seamGeometry, gap, '细窄木板拼缝');
    seam.position.set(x,leafHeight / 2,front + .0002);
    seam.castShadow = false;
  }
  for (const [x, y, w, h, direction] of [
    [.091,1.098,.031,1.906,'along'], [.716,1.098,.027,1.906,'along'],
    [.403,2.036,.63,.030,'across'], [.403,.160,.63,.029,'across'],
  ]) {
    box(leaf, timber, [w,h,.021], [x,y,front + faceDepth], '中央雕刻板素框', .004, direction);
    box(leaf, fillet, [direction === 'along' ? .007 : w - .027,
      direction === 'along' ? h - .03 : .006,.006],
    [x + (direction === 'along' ? (x < .4 ? .010 : -.010) : 0),
      y + (direction === 'across' ? (y > 1 ? -.009 : .009) : 0),front + faceDepth + .011],
    '中央雕刻板内缘', .0014, direction);
  }
  // A broad mid-rail braces the reverse without breaking the carved silhouette.
  box(leaf, beam, [.836,.105,.035], [leafWidth / 2,1.11,-.049], '背面承重横档', .005, 'across');

  const pegGeometry = new T.CylinderGeometry(.009,.009,.006,12);
  pegGeometry.rotateX(Math.PI / 2);
  for (const x of [.044,.852]) {
    for (const y of [.19,.223,.592,1.47,1.91,1.943]) {
      const peg = mesh(leaf, pegGeometry, pegs, '深色木榫钉');
      peg.position.set(x,y,front + .001);
    }
  }
  for (const x of [.068,.118,.781,.832]) {
    const peg = mesh(leaf, pegGeometry, pegs, '背面横档木榫');
    peg.rotation.y = Math.PI;
    peg.position.set(x,1.11,-.067);
  }
  return { obstacles, wood, relief };
}

function raisedShape(parent, shape, material, name, position, depth, bevel) {
  const result = mesh(parent, new T.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSegments: 2, bevelSize: bevel,
    bevelThickness: bevel * .75, curveSegments: 9,
  }), material, name);
  result.position.set(...position);
  return result;
}

function castRingGeometry() {
  // Closed bevel around a ring that is wider at its face than its back.
  const bands = [[.063,-.004], [.066,-.008], [.081,-.008], [.086,-.003],
    [.086,.004], [.081,.010], [.068,.011], [.063,.004]];
  const steps = 64, corners = bands.length;
  const points = [], indices = [];
  for (let i = 0; i < steps; ++i) {
    const angle = i / steps * Math.PI * 2;
    for (let k = 0; k < corners; ++k) {
      const [radius,z] = bands[k];
      points.push(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
      const a = i * corners + k, b = i * corners + (k + 1) % corners;
      const c = ((i + 1) % steps) * corners + k;
      const d = ((i + 1) % steps) * corners + (k + 1) % corners;
      indices.push(a,c,b,b,c,d);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addKnocker(leaf, root) {
  const muted = new T.MeshStandardMaterial({ color: '#7f5843', metalness: .48, roughness: .59 });
  const handleMaterial = new T.MeshStandardMaterial({
    color: '#d5a27b', metalness: .48, roughness: .46, emissive: '#edb054', emissiveIntensity: 0,
  });
  const recess = new T.MeshStandardMaterial({ color: '#46342a', metalness: .32, roughness: .70 });
  const edge = new T.MeshStandardMaterial({ color: '#b18361', metalness: .51, roughness: .52 });

  const knocker = new T.Group();
  knocker.name = '铜兽面衔环';
  knocker.position.set(.801,1.109,front + .001);
  leaf.add(knocker);
  box(knocker, muted, [.151,.154,.008], [0,0,.004], '方形铜底板', .002);
  for (const sign of [-1,1]) {
    box(knocker, edge, [.146,.0034,.0031], [0,sign * .072,.009], '方底板凸边');
    box(knocker, edge, [.0034,.145,.0031], [sign * .071,0,.009], '方底板凸边');
    for (const top of [-1,1]) {
      const pin = mesh(knocker, new T.SphereGeometry(.0062,10,6), edge, '铜座铆钉');
      pin.position.set(sign * .063,top * .064,.010);
      pin.scale.z = .48;
    }
  }
  const line = (points, radius, material, name) => {
    const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
    return mesh(knocker, new T.TubeGeometry(path, Math.max(7, 4 * points.length), radius, 6, false), material, name);
  };
  const spot = (x,y,z,size,scale,material,name) => {
    const result = mesh(knocker,new T.SphereGeometry(size,13,8),material,name);
    result.position.set(x,y,z);
    result.scale.set(...scale);
    return result;
  };

  const mask = new T.Shape();
  mask.moveTo(0,.063);
  mask.bezierCurveTo(.022,.052,.022,.033,.047,.038);
  mask.bezierCurveTo(.067,.054,.084,.046,.081,.029);
  mask.bezierCurveTo(.076,.011,.064,.004,.063,-.008);
  mask.bezierCurveTo(.073,-.027,.042,-.045,.024,-.035);
  mask.bezierCurveTo(.017,-.044,.011,-.052,0,-.047);
  mask.bezierCurveTo(-.011,-.052,-.017,-.044,-.024,-.035);
  mask.bezierCurveTo(-.042,-.045,-.073,-.027,-.063,-.008);
  mask.bezierCurveTo(-.064,.004,-.076,.011,-.081,.029);
  mask.bezierCurveTo(-.084,.046,-.067,.054,-.047,.038);
  mask.bezierCurveTo(-.022,.033,-.022,.052,0,.063);
  raisedShape(knocker,mask,edge,'兽面铜浮雕',[0,0,.010],.007,.003);

  for (const side of [-1,1]) {
    const mirror = points => points.map(([x, y, z]) => [x * side, y, z]);
    line(mirror([[.019,.027,.022],[.042,.036,.022],[.058,.048,.020],[.079,.051,.020],
      [.086,.040,.020],[.079,.028,.023],[.065,.031,.026],[.065,.040,.026]]),
    .0062,handleMaterial,'兽面回卷角');
    line(mirror([[.013,.024,.030],[.026,.017,.025],[.040,.018,.023],[.059,.024,.022]]),
      .0043,handleMaterial,'凸起铜眉');
    spot(side * .031,.004,.025,.0142,[1.14,.91,.36],recess,'兽面眸窝');
    spot(side * .031,.004,.031,.0108,[1,.88,.48],handleMaterial,'兽面圆眼');
    line(mirror([[.050,.010,.022],[.062,-.004,.021],[.053,-.023,.023],[.039,-.030,.025],
      [.031,-.022,.028],[.037,-.014,.030],[.045,-.017,.027]]),
    .0039,handleMaterial,'兽面颊线');
    line(mirror([[.050,.062,.009],[.035,.062,.009],[.035,.053,.010],[.045,.053,.010]]),
      .00155,edge,'底板上角回纹');
    line(mirror([[.049,-.061,.009],[.056,-.061,.009],[.056,-.050,.010],[.063,-.050,.010]]),
      .00155,edge,'底板下角回纹');
  }
  line([[0,.060,.021],[0,.048,.030],[0,.036,.033],[0,.022,.039],[0,-.002,.043],[0,-.021,.044]],
    .0065,handleMaterial,'兽鼻脊线');
  spot(0,-.023,.038,.015,[1.09,.67,.68],handleMaterial,'兽面鼻吻');
  for (const side of [-1,1]) {
    spot(side * .0073,-.023,.047,.003,[1,.65,.31],recess,'兽面鼻孔');
  }
  line([[-.019,-.034,.029],[0,-.040,.040],[.019,-.034,.029]],
    .0045,recess,'兽口阴线');
  const clasp = mesh(knocker,new T.TorusGeometry(.013,.0045,8,22,Math.PI * 2),handleMaterial,'铜接环扣');
  clasp.position.set(0,-.041,.035);
  clasp.rotation.y = .38;
  const ring = mesh(knocker,castRingGeometry(),handleMaterial,'圆形厚铜门环');
  ring.position.set(0,-.122,.038);

  const hingeGeometry = new T.CylinderGeometry(.011,.011,.105,18);
  for (const where of [.356,1.872]) {
    const pivot = mesh(root,hingeGeometry,edge,'左侧铜合页转轴');
    pivot.position.set(-SONG_DOOR_WIDTH / 2,SONG_OPENING_BOTTOM + .004 + where,front + .012);
    const strap = box(leaf, muted,[.039,.056,.005],[.022,where,front + .003],'左侧铜合页叶');
    strap.castShadow = false;
    for (const d of [-.016,.016]) {
      const screw = mesh(leaf, new T.SphereGeometry(.0047,9,6), edge, '合页铜铆钉');
      screw.position.set(.026,where + d,front + .008);
      screw.scale.z = .51;
    }
  }
  return handleMaterial;
}

function addWarmOpening(root) {
  // The cone fits through the aperture, then spreads across the rock on the approach side.
  const sunlight = new T.SpotLight('#ffcf83', 0, 6.5, .219, .85, 2);
  sunlight.name = '穿过门洞的阳光';
  sunlight.position.set(.17, 1.94, -1.35);
  sunlight.target.position.set(-.20, -.07, 1.15);
  root.add(sunlight, sunlight.target);

  const direction = new T.Vector3().subVectors(sunlight.target.position, sunlight.position).normalize();
  const side = new T.Vector3().crossVectors(direction, T.Object3D.DEFAULT_UP).normalize();
  const up = new T.Vector3().crossVectors(side, direction);
  const point = new T.Vector3();
  const random = seeded(376);
  const dustCount = 13;
  const particles = Array.from({ length: dustCount }, () => ({
    distance: T.MathUtils.lerp(1.98, 2.72, random()),
    side: T.MathUtils.lerp(-.28, .28, random()),
    height: T.MathUtils.lerp(-.24, .25, random()),
    phase: random() * Math.PI * 2,
    pace: T.MathUtils.lerp(.47, 1.06, random()),
    size: T.MathUtils.lerp(.7, 1.17, random()),
    brightness: T.MathUtils.lerp(.25, .69, random()),
  }));

  const geometry = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array(dustCount * 3), 3);
  positions.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('aSize', new T.Float32BufferAttribute(particles.map(particle => particle.size), 1));
  geometry.setAttribute('aBrightness', new T.Float32BufferAttribute(particles.map(particle => particle.brightness), 1));
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uReveal: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aBrightness;
      varying float vBrightness;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(aSize * 8. / max(1., -view.z), 1., 4.);
        vBrightness = aBrightness;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uReveal;
      varying float vBrightness;
      void main() {
        float radius = length(gl_PointCoord - .5) * 2.;
        float softDot = 1. - smoothstep(.04, 1., radius);
        gl_FragColor = vec4(.98, .76, .43, softDot * vBrightness * uReveal * .66);
      }`,
  });
  const dust = new T.Points(geometry, material);
  dust.name = '阳光里的浮尘';
  dust.visible = false;
  root.add(dust);

  let elapsed = 0;
  function positionDust() {
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[i];
      const phase = particle.phase + elapsed * particle.pace;
      point.copy(sunlight.position)
        .addScaledVector(direction, particle.distance + Math.sin(phase * .74) * .047)
        .addScaledVector(side, particle.side + Math.sin(phase) * .062)
        .addScaledVector(up, particle.height + Math.cos(phase * 1.23) * .044);
      positions.setXYZ(i, point.x, point.y, point.z);
    }
    positions.needsUpdate = true;
  }
  positionDust();
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += .18;

  return {
    reveal(progress) {
      const revealed = T.MathUtils.smoothstep(progress, .19, .9);
      sunlight.intensity = 40 * revealed;
      material.uniforms.uReveal.value = revealed;
      dust.visible = revealed > 0;
    },
    updateEffects(delta) {
      if (!dust.visible) return;
      elapsed += delta;
      positionDust();
    },
  };
}

export function addSongDoor(root, hinge, { warmReveal = true } = {}) {
  root.name = '宋式浅木门';
  hinge.name = '宋式实木门扇';
  hinge.position.set(-SONG_DOOR_WIDTH / 2, SONG_OPENING_BOTTOM + .004, 0);
  const { obstacles, wood, relief } = addWoodwork(root, hinge);
  addSongDoorRelief(hinge, { wood, relief });
  const handleMaterial = addKnocker(hinge, root);
  return {
    obstacles,
    ...(warmReveal ? addWarmOpening(root) : {}),
    setHandleHint(enabled) {
      handleMaterial.emissiveIntensity = enabled ? .071 : 0;
    },
  };
}
