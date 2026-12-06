import * as T from 'three';

const { clamp, lerp, smoothstep } = T.MathUtils;
const tau = Math.PI * 2;
const colorTable = new Map();
const vec = (a) => new T.Vector3(...a);
const unit = (a) => vec(a).normalize();
const ease = (a, b, t) => smoothstep(t, a, b);
const color = (value) => {
  if (value.isColor) return value;
  if (!colorTable.has(value)) colorTable.set(value, new T.Color(value));
  return colorTable.get(value);
};
const dye = (a, b, amount) => color(a).clone().lerp(color(b), clamp(amount, 0, 1));

// 在同一套静止姿态坐标内雕出各片表面；坐标、颜色和骨骼权重一同打包。
// 每个角色只有一张网格，布纹、毛色和面部细节都随骨骼变形。
function sculpture(name) {
  const positions = [], colors = [], joints = [], weights = [], triangles = [];
  const bones = [];
  const skeletonRoot = new T.Bone();
  skeletonRoot.name = '原点';
  function bone(label, parent, xyz) {
    const node = new T.Bone();
    node.name = label;
    node.rest = vec(xyz);
    node.slot = bones.length;
    node.position.copy(node.rest);
    if (parent) node.position.sub(parent.rest);
    (parent || skeletonRoot).add(node);
    bones.push(node);
    return node;
  }
  function vertex(p, paint, binding) {
    const c = color(paint);
    const i = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    colors.push(c.r, c.g, c.b);
    if (binding.nodes) {
      for (let j=0;j<4;j++) {
        joints.push(binding.nodes[j]?.slot ?? 0);
        weights.push(binding.factors[j] ?? 0);
      }
    } else if (Array.isArray(binding)) {
      const [a, b, t] = binding;
      joints.push(a.slot, b.slot, 0, 0);
      weights.push(1 - t, t, 0, 0);
    } else {
      joints.push(binding.slot, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    return i;
  }
  const tri = (a, b, c) => triangles.push(a, b, c);
  function finish() {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(joints, 4));
    geo.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
    geo.setIndex(triangles);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mat = new T.MeshStandardMaterial({
      vertexColors: true, roughness: 0.94, side: T.DoubleSide,
    });
    // 在未蒙皮的局部坐标里取样，毛流和织纹会跟着身体弯曲。
    const fur = name === '赤狐';
    mat.customProgramCacheKey = () => fur ? 'fox-coat' : 'woven-cloth';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = 'varying vec3 dyeAt;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\n dyeAt = position;');
      const detail = fur ? `
        float flow = .11 * sin(dyeAt.z * 5.2 + dyeAt.x * 2.8) + dyeAt.y + abs(dyeAt.x)*.56;
        vec2 fibre = vec2(dyeAt.z * 61. + dyeAt.x * 29., flow * 228.);
        float w = 1.-smoothstep(.28,2.,max(fwidth(fibre.x),fwidth(fibre.y)));
        float haze = dyeNoise(vec2(dyeAt.z * 11. + dyeAt.y * 3.,flow*49.));
        float strands = dyeNoise(fibre + haze * 1.7) - .48;
        diffuseColor.rgb *= .959 + .088 * haze + w * strands * .19;
      ` : `
        vec2 p = vec2(dyeAt.x + .43*dyeAt.z, dyeAt.y);
        float cloud = dyeNoise(p*vec2(41.,17.));
        vec2 weave=p*vec2(390.,516.);
        float detail=1.-smoothstep(.4,2.2,max(fwidth(weave.x),fwidth(weave.y)));
        diffuseColor.rgb *= .94+.12*cloud + .035*detail*sin(weave.x)*sin(weave.y);
      `;
      shader.fragmentShader = `varying vec3 dyeAt;
        float dyeHash(vec2 p){vec3 s=fract(p.xyx*.1031);s+=dot(s,s.yzx+33.33);return fract((s.x+s.y)*s.z);}
        float dyeNoise(vec2 p){
          vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(dyeHash(i),dyeHash(i+vec2(1.,0.)),f.x),
                     mix(dyeHash(i+vec2(0.,1.)),dyeHash(i+1.),f.x),f.y);
        }\n` + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + detail);
    };
    const root = new T.Group();
    root.name = name;
    const mesh = new T.SkinnedMesh(geo, mat);
    mesh.name = name + '·形体';
    mesh.add(skeletonRoot);
    mesh.updateMatrixWorld(true);
    const skeleton = new T.Skeleton(bones);
    mesh.bind(skeleton);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 站立与蜷卧的包围体差异很大。场内角色数量很少，保留完整的动画轮廓。
    mesh.frustumCulled = false;
    geo.addEventListener('dispose', () => skeleton.dispose());
    root.add(mesh);
    return root;
  }
  return { bone, vertex, tri, finish };
}

// 曲线经过每个实测截面；半径、肤色与关节权重分别插值。
function sectionAt(rows, f) {
  const i = Math.min(rows.length - 2, Math.floor(f));
  const t = f - i;
  const p = rows[Math.max(0, i - 1)], a = rows[i], b = rows[i + 1];
  const q = rows[Math.min(rows.length - 1, i + 2)];
  const t2 = t * t, t3 = t2 * t;
  return a.map((v, j) => (2 * t3 - 3 * t2 + 1) * v + (-2 * t3 + 3 * t2) * b[j]
    + (t3 - 2 * t2 + t) * (b[j] - p[j]) * 0.45 + (t3 - t2) * (q[j] - v) * 0.45);
}

function loft(s, rows, owner, pigment, options = {}) {
  const { sides = 18, subdiv = 2, plane, guide = [1, 0, 0], shape } = options;
  const slices = (rows.length - 1) * subdiv;
  const firstAxis = vec(guide).normalize();
  const rings = [];
  for (let i = 0; i <= slices; i++) {
    const f = i / subdiv, t = i / slices;
    const row = sectionAt(rows, f), center = vec(row.slice(0, 3));
    let a, b;
    if (plane) {
      [a, b] = plane;
    } else {
      const before = vec(sectionAt(rows, Math.max(0, f - 0.012)).slice(0, 3));
      const after = vec(sectionAt(rows, Math.min(rows.length - 1, f + 0.012)).slice(0, 3));
      const tangent = after.sub(before).normalize();
      const reference = Math.abs(tangent.dot(firstAxis)) < 0.945 ? firstAxis : new T.Vector3(0, 0, 1);
      a = reference.clone().addScaledVector(tangent, -reference.dot(tangent)).normalize();
      b = a.clone().cross(tangent).normalize();
    }
    const ring = [];
    for (let j = 0; j < sides; j++) {
      const theta = j / sides * tau, c = Math.cos(theta), h = Math.sin(theta);
      const p = center.clone().addScaledVector(a, Math.max(0.0005, row[3]) * c)
        .addScaledVector(b, Math.max(0.0005, row[4]) * h);
      if (shape) shape(p, t, theta, c, h, center);
      const brush = typeof pigment === 'function' ? pigment(t, theta, c, h, p) : pigment;
      const skin = typeof owner === 'function' ? owner(t, p, theta) : owner;
      ring.push(s.vertex(p, brush, skin));
    }
    rings.push(ring);
  }
  for (let i = 0; i < slices; i++) {
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      s.tri(rings[i][j], rings[i + 1][j], rings[i][k]);
      s.tri(rings[i][k], rings[i + 1][j], rings[i + 1][k]);
    }
  }
  for (const tip of [0, slices]) {
    const ring = rings[tip];
    for (let j = 1; j < sides - 1; j++) {
      if (tip) s.tri(ring[0], ring[j + 1], ring[j]);
      else s.tri(ring[0], ring[j], ring[j + 1]);
    }
  }
}

const xy = [vec([1, 0, 0]), vec([0, 1, 0])];
const xz = [vec([1, 0, 0]), vec([0, 0, 1])];

function ellipsoid(s, owner, xyz, radii, pigment, rotation = [], sides = 16) {
  const center = vec(xyz), [rx, ry, rz] = radii;
  const q = new T.Quaternion().setFromEuler(new T.Euler(...rotation));
  const rings = [];
  const slices = Math.max(6, Math.round(sides / 2));
  for (let i = 0; i <= slices; i++) {
    const angle = -Math.PI / 2 + (0.001 + (Math.PI - 0.002) * i / slices);
    const w = Math.cos(angle), y = Math.sin(angle), ring = [];
    for (let j = 0; j < sides; j++) {
      const a = tau * j / sides, c = Math.cos(a), h = Math.sin(a);
      const p = new T.Vector3(rx * w * c, ry * y, rz * w * h).applyQuaternion(q).add(center);
      const tone = typeof pigment === 'function' ? pigment(i / slices, a, c, h, p) : pigment;
      ring.push(s.vertex(p, tone, owner));
    }
    rings.push(ring);
  }
  for (let i = 0; i < slices; i++) {
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      s.tri(rings[i][j], rings[i + 1][j], rings[i][k]);
      s.tri(rings[i][k], rings[i + 1][j], rings[i + 1][k]);
    }
  }
}

function strip(s, rows, owner, pigment) {
  const edges = rows.map(([a, b], i) => {
    const t = i / (rows.length - 1);
    return [a, b].map((v, j) => {
      const p = vec(v);
      return s.vertex(p, typeof pigment === 'function' ? pigment(t, j) : pigment,
        typeof owner === 'function' ? owner(t, p) : owner);
    });
  });
  for (let i = 0; i < edges.length - 1; i++) {
    s.tri(edges[i][0], edges[i + 1][0], edges[i][1]);
    s.tri(edges[i][1], edges[i + 1][0], edges[i + 1][1]);
  }
}

function cord(s, owner, points, radii, pigment, guide = [1, 0, 0]) {
  loft(s, points.map((p, i) => [...p, radii[i], radii[i]]), owner, pigment,
    { sides: 7, subdiv: 2, guide });
}

function between(nodes, t) {
  const f = clamp(t, 0, 1) * (nodes.length - 1), i = Math.min(nodes.length - 2, Math.floor(f));
  return [nodes[i], nodes[i + 1], f - i];
}

const red = '#cf6129', sunFur = '#ec8841', shadowFur = '#984522';
const ivory = '#f3debb', white = '#fff0ce', soot = '#352d2c', ink = '#272426';

function foxEar(s, skull, side) {
  const x = (n) => n * side;
  const ear = s.bone('狐耳', skull, [x(0.102), 0.721, -0.337]);
  const levels = [
    [0.105, 0.719, -0.337, 0.076, 0.071],
    [0.111, 0.757, -0.338, 0.082, 0.065],
    [0.123, 0.813, -0.326, 0.063, 0.047],
    [0.143, 0.869, -0.305, 0.039, 0.029],
    [0.163, 0.916, -0.292, 0.013, 0.011],
    [0.172, 0.932, -0.289, 0.001, 0.001],
  ].map(([a, y, z, w, d]) => [x(a), y, z, w, d]);
  loft(s, levels, ear, (t, a, c, h) => {
    const back = ease(-0.35, 0.66, h);
    const rim = ease(0.43, 0.88, Math.abs(c));
    const hollow = (1-ease(-.99,-.61,h))*ease(.07,.27,t)*(1-ease(.68,.90,t));
    let fleece = dye('#edb583', red, rim);
    fleece = dye(fleece, '#8c554c', hollow*.87);
    fleece = dye(fleece, '#40332f', back * (0.45 + 0.55*t));
    return dye(fleece, ink, ease(0.63,0.92,t)*(.65+back*.35));
  }, {plane:xz,sides:26,subdiv:3,shape:(v,t,a,c,h) => {
    v.z+=.034*(1-t)*(1-ease(-1,-.44,h))*ease(.02,.24,t);
  }});
  return ear;
}

function foxFace(s, skull) {
  const headRows = [
    [0, .602, -.249, .060, .085], [0, .634, -.305, .141, .140],
    [0, .644, -.379, .164, .147], [0, .625, -.438, .153, .132],
    [0, .605, -.489, .126, .103], [0, .576, -.552, .083, .064],
    [0, .557, -.635, .055, .043], [0, .556, -.691, .039, .029],
    [0, .563, -.711, .011, .013],
  ];
  loft(s, headRows, skull, (t, a, c, h) => {
    const lower = 1 - ease(-0.38, -0.09, h + 0.11 * Math.sin(t * 9));
    const cheeks = (1 - ease(0.35, .83, t)) * (1 - ease(-.1, .21, h));
    let fur = dye(red, sunFur, .29 + .33 * Math.max(h, 0));
    fur = dye(fur, ivory, Math.max(lower, cheeks * .78));
    return dye(fur, '#724e38', ease(.66, .95, t) * ease(-.1, .7, h) * .7);
  }, {plane:xy,sides:32,subdiv:3,shape:(p,t,a,c,h) => {
    const ruff=(1-ease(.20,.43,t))*ease(-.83,-.28,h)*(1-ease(-.02,.29,h));
    p.x+=c*.026*ruff;
    p.z+=.037*ruff*(.78+.22*Math.cos(a*9));
    p.y-=.017*ruff;
  }});
  ellipsoid(s, skull, [0,.566,-.705], [.042,.027,.024], ink);
  const eyes = [];
  for (const side of [-1, 1]) {
    const x = (n) => side * n;
    // 眼线顺着颧骨画到吻部；后缘的两撮白毛延伸颊部轮廓。
    strip(s, [
      [[x(.081),.586,-.547],[x(.075),.578,-.564]],
      [[x(.113),.627,-.506],[x(.109),.609,-.509]],
      [[x(.146),.658,-.459],[x(.145),.635,-.458]],
      [[x(.153),.665,-.442],[x(.151),.655,-.446]],
    ], skull, (t) => dye('#906344', '#382c29', .35 + .65 * t));
    const eye = s.bone('狐眼', skull, [x(.118),.650,-.478]);
    eyes.push(eye);
    ellipsoid(s, eye, [x(.118),.650,-.479], [.014,.015,.032], '#292626',
      [side * .01, side * -.59, side * .05], 14);
    ellipsoid(s, eye, [x(.125),.651,-.484], [.009,.010,.014], '#ad7839',
      [0, side * -.63, 0], 12);
    ellipsoid(s, eye, [x(.131),.651,-.487], [.003,.008,.0038], ink, [], 10);
    ellipsoid(s, eye, [x(.131),.655,-.492], [.0025,.0028,.0028], white, [], 8);
    cord(s, skull, [[x(.148),.669,-.447],[x(.129),.678,-.472],[x(.108),.661,-.496]],
      [.001,.009,.002], '#e6a363');
    cord(s, skull, [[x(.035),.551,-.687],[x(.055),.536,-.640],[x(.072),.546,-.588]],
      [.0015,.0029,.001], '#5f493d');
  }
  return { eyes, ears: [-1, 1].map((sign) => foxEar(s, skull, sign)) };
}

// 矢状面双连杆，末节始终能落在脚掌上；同一求解也用于人脚的迈步。
function sagittal(a, b) {
  const dy = a.y - b.y, forward = a.z - b.z;
  return { length: Math.hypot(dy, forward), angle: Math.atan2(forward, dy) };
}

function solveLeg(leg, down, forward, bend) {
  const l1 = leg.a.length, l2 = leg.b.length;
  const distance = clamp(Math.hypot(down, forward), Math.abs(l1-l2)+.0001, l1+l2-.0001);
  const middle = Math.atan2(forward, down);
  const offset = Math.acos(clamp((l1*l1+distance*distance-l2*l2)/(2*l1*distance), -1, 1));
  const first = middle + bend * offset;
  const second = Math.atan2(distance*Math.sin(middle)-l1*Math.sin(first),
    distance*Math.cos(middle)-l1*Math.cos(first));
  return [first - leg.a.angle, second - leg.b.angle];
}

function foxLeg(s, torso, side, hind) {
  const x = side * (hind ? .116 : .107);
  const row = (y,z,w,d) => [x,y,z,w,d];
  const profile = hind
    ? [row(.462,.279,.040,.070),row(.402,.263,.081,.098),row(.314,.205,.074,.083),
      row(.270,.179,.062,.069),row(.245,.206,.049,.054),row(.195,.275,.040,.048),
      row(.147,.334,.037,.043),row(.121,.322,.029,.031),row(.064,.296,.025,.028),
      row(.045,.289,.027,.028)]
    : [row(.470,-.183,.040,.055),row(.412,-.171,.061,.071),row(.341,-.149,.052,.056),
      row(.300,-.136,.044,.048),row(.259,-.151,.035,.038),row(.195,-.176,.030,.033),
      row(.146,-.197,.027,.029),row(.111,-.204,.024,.027),row(.060,-.218,.023,.025),
      row(.044,-.221,.026,.025)];
  const top = s.bone('腿根',torso,profile[0].slice(0,3));
  const knee = s.bone('膝',top,profile[3].slice(0,3));
  const hock = s.bone('跗',knee,profile[6].slice(0,3));
  const paw = s.bone('掌',hock,profile[8].slice(0,3));
  const bindings = [top,top,top,knee,knee,knee,hock,hock,paw,paw];
  loft(s,profile,(t) => between(bindings,t),(t,a,c,h,p) => {
    const line = (hind ? .240 : .275) + .026*c + .010*Math.sin(3*a);
    return dye(soot, dye(shadowFur, red, .53 + .35 * c * side),ease(line-.028,line+.030,p.y));
  }, {sides:16});
  const z = paw.rest.z;
  loft(s,[
    row(.045,z+.031,.014,.024),row(.040,z+.012,.032,.032),row(.036,z-.020,.044,.034),
    row(.027,z-.055,.046,.025),row(.023,z-.082,.032,.020),row(.020,z-.093,.009,.009),
  ],paw, (t,a,c,h) => dye(ink,soot,.55+.35*h),{plane:xy,sides:16});
  return { top,knee,hock,paw,hind,side,a:sagittal(top.rest,knee.rest),
    b:sagittal(knee.rest,hock.rest), c:sagittal(hock.rest,paw.rest) };
}

function foxTail(s) {
  const rows = [
    [0,.472,.362,.071,.078],[-.006,.450,.473,.089,.095],[-.016,.390,.582,.113,.121],
    [-.038,.313,.704,.133,.144],[-.078,.248,.840,.144,.150],[-.146,.210,.969,.137,.146],
    [-.234,.208,1.081,.115,.128],[-.315,.234,1.169,.077,.087],
    [-.383,.269,1.230,.038,.044],[-.423,.294,1.260,.002,.003],
  ];
  const sleep = [
    [.030,.223,.363],[-.058,.189,.450],[-.171,.161,.478],[-.273,.151,.419],
    [-.346,.150,.298],[-.375,.148,.152],[-.358,.148,.010],[-.313,.151,-.112],
    [-.252,.164,-.204],[-.186,.184,-.256],
  ].map(vec);
  const nodes = rows.map((r,i) => s.bone('蓬尾' + i,null,r.slice(0,3)));
  loft(s,rows,(t) => between(nodes,t),(t,a,c,h) => {
    const edge = .630 + .050*Math.sin(5*a+.9) + .022*Math.sin(9*a);
    const base = dye(shadowFur,sunFur,.46 + .24*c + .11*Math.sin(a*3+t*7));
    const streak = .26 * ease(.20,.8,t) * ease(.30,.94,Math.cos(a-.8));
    return dye(dye(base,'#713d2e',streak),dye(ivory,white,.4+.3*c),ease(edge-.018,edge+.019,t));
  }, {sides:30,subdiv:3});
  const rest = nodes.map((n) => n.rest);
  const target = rest.map(() => new T.Vector3());
  const tangents = rest.map((_,i) => rest[Math.min(rest.length-1,i+1)].clone()
    .sub(rest[Math.max(0,i-1)]).normalize());
  const direction = new T.Vector3();
  return function updateTail(w, phase, pace, time, bob) {
    for (let i=0; i<nodes.length; i++) {
      const u=i/(nodes.length-1);
      target[i].lerpVectors(sleep[i],rest[i],w);
      target[i].x += (Math.sin(time*1.32-u*2.1)*.019 + Math.sin(phase-u*2.6)*pace*.077)*u*w;
      target[i].y += bob*(1-u)*w + Math.sin(time*1.5-u*2)*u*(.004+.006*w)
        + pace*w*u*Math.sin(phase*2-u*3)*.026;
    }
    nodes.forEach((n,i) => {
      n.position.copy(target[i]);
      direction.subVectors(target[Math.min(target.length-1,i+1)],target[Math.max(0,i-1)]).normalize();
      n.quaternion.setFromUnitVectors(tangents[i],direction);
    });
  };
}

export function createFox() {
  const s=sculpture('赤狐'), body=s.bone('腰胯',null,[0,.458,.175]);
  const chest=s.bone('胸',body,[0,.470,-.123]), neck=s.bone('颈',chest,[0,.531,-.230]);
  const skull=s.bone('头',neck,[0,.609,-.336]);
  const rows = [
    [0,.435,.468,.018,.041],[0,.442,.440,.111,.129],[0,.457,.364,.169,.183],
    [0,.464,.252,.178,.194],[0,.465,.122,.154,.167],[0,.473,-.008,.154,.171],
    [0,.478,-.124,.169,.195],[0,.495,-.216,.166,.198],[0,.532,-.298,.145,.174],
    [0,.567,-.363,.118,.129],[0,.591,-.418,.075,.092],[0,.605,-.449,.017,.043],
  ];
  const furBinding=(t) => t<.54 ? [body,chest,ease(.18,.54,t)]
    : [chest,neck,ease(.60,.91,t)];
  loft(s,rows,furBinding,(t,a,c,h) => {
    const fleck=.032*Math.sin(a*9+t*23)+.020*Math.cos(a*13-t*14);
    const vermilion=dye(shadowFur,sunFur,.46+.22*c*c+.14*Math.sin(t*3.7)+fleck);
    const spine=ease(.50,.98,h)*(.34+.25*(1-t));
    const bib = ease(.59,.81,t) * (1-ease(-.29,.17,h+.065*Math.cos(a*4+t*10)));
    const belly=(1-ease(-1,-.57,h))*.55;
    return dye(dye(vermilion,'#a44725',spine),ivory,Math.max(belly,bib));
  },{plane:xy,sides:36,subdiv:3,shape:(v,t,a,c,h,center) => {
    const bib=ease(.50,.71,t)*(1-ease(.74,.96,t))*(1-ease(-.63,-.04,h));
    const ruff=(.6+.4*Math.cos(a*12+t*10))*bib;
    v.y-=.015*ruff;
    v.z+=.018*ruff;
    const flank=(v.x-center.x)*.011*Math.sin(a*7+t*12)*Math.sin(Math.PI*t);
    v.x+=flank;
  }});
  const {eyes,ears}=foxFace(s,skull);
  const legs=[];
  for (const side of [-1,1]) {
    legs.push(foxLeg(s,chest,side,false),foxLeg(s,body,side,true));
  }
  const updateTail=foxTail(s), root=s.finish();
  let phase=0;
  function update({time=0,delta=0,speed=0,wake=1}={}) {
    const w=clamp(wake,0,1), lift=ease(.05,.87,w), stand=ease(.25,1,w);
    const pace=ease(.03,1.6,Math.abs(speed))*stand;
    phase=(phase+Math.max(0,delta)*(5.5+Math.abs(speed)*2.6))%tau;
    const breath=Math.sin(time*2.1)*.004;
    const bob=breath+pace*(.010-.018*Math.cos(phase*2));
    body.position.set(.015*(1-stand),body.rest.y-.267*(1-stand)+bob,body.rest.z);
    body.rotation.set(-.030*(1-stand)+pace*.020*Math.sin(phase*2),
      -.16*(1-lift),-.06*(1-stand)+pace*.017*Math.cos(phase));
    chest.rotation.set(-.10*(1-lift)-pace*.018*Math.sin(phase*2),.42*(1-lift),0);
    neck.rotation.set(-.43*(1-lift)+.045*Math.sin(time*1.1)*lift,
      1.0*(1-lift)+.09*Math.sin(time*.67)*lift,-.16*(1-lift));
    neck.position.y=neck.rest.y-chest.rest.y-.035*(1-lift);
    skull.rotation.set(.10*(1-lift)-pace*.055*Math.cos(phase*2),
      .49*(1-lift)+.075*Math.sin(time*.91+.4)*lift,.055*Math.sin(time*.76)*lift);
    const blink=Math.pow(Math.max(0,Math.cos(time*1.51+.8)),110);
    eyes.forEach((eye) => { eye.scale.y=.055+.945*ease(.07,.53,w)*(1-.94*blink); });
    ears.forEach((ear,i) => {
      const sign=i ? 1 : -1;
      const twitch=Math.pow(Math.max(0,Math.sin(time*1.15+i*2.3)),6);
      ear.rotation.set(.34*(1-lift)-.075*twitch,-sign*(.25*(1-lift)+.09*twitch),
        -sign*(.45*(1-lift)+.035*twitch));
    });
    for (const leg of legs) {
      const p=phase+(leg.side<0 ? Math.PI : 0)+(leg.hind ? Math.PI+.18 : 0);
      const stride=(leg.hind ? .165 : .183)*pace, swing=Math.max(0,-Math.cos(p));
      const goalZ=leg.paw.rest.z+Math.sin(p)*stride+(!leg.hind ? .096 : -.112)*(1-stand);
      const goalY=leg.paw.rest.y+swing*swing*pace*.094+.024*(1-stand);
      const last=leg.c.angle+pace*(.26*Math.sin(p)-.28*swing)+(leg.hind?.52:-.44)*(1-stand);
      const hockForward=leg.top.rest.z-goalZ-leg.c.length*Math.sin(last);
      const hockDown=leg.top.rest.y-.267*(1-stand)+bob-goalY-leg.c.length*Math.cos(last);
      const [upper,lower]=solveLeg(leg,hockDown,hockForward,leg.hind ? 1 : -1);
      leg.top.rotation.x=upper;
      leg.knee.rotation.x=lower-upper;
      leg.hock.rotation.x=last-leg.c.angle-lower;
      leg.paw.rotation.x=-(last-leg.c.angle)+pace*.24*swing;
    }
    updateTail(stand,phase,pace,time,bob);
  }
  update();
  return {root,update};
}

const jadeDress = {
  coat:'#74a69a',light:'#a3c4a6',shadow:'#41776e',edge:'#376759',paper:'#e8dfbc',
  pleat:'#b5ae8d',sash:'#456e60',tie:'#c38965',gold:'#d9bf84',boot:'#536157',
  skin:'#d4ab87',blush:'#bd896f',hair:'#2d3733',strand:'#494b3b',
};
const faceRows=[
  [0,1.380,-.011,.024,.036],[0,1.394,-.012,.050,.056],[0,1.418,-.011,.066,.074],
  [0,1.460,-.004,.081,.086],[0,1.500,-.002,.087,.091],[0,1.555,.001,.089,.093],
  [0,1.597,.005,.084,.090],[0,1.631,.010,.057,.062],[0,1.646,.014,.010,.016],
];

function atHeight(rows,y) {
  let i=1;
  while(i<rows.length-1 && rows[i][1]<y) i++;
  const a=rows[i-1],b=rows[i],t=clamp((y-a[1])/(b[1]-a[1]),0,1);
  return a.map((v,j)=>lerp(v,b[j],t));
}

function hairCap(s, owner, p) {
  const rings=[];
  for (let i=0;i<=11;i++) {
    const u=i/11, ring=[];
    for (let j=0;j<36;j++) {
      const a=tau*j/36, c=Math.cos(a), h=Math.sin(a);
      const fringe=1.461+.097*ease(-.40,.94,-h)+.006*Math.sin(3*a+.5);
      const y=lerp(fringe,1.663,u), row=atHeight(faceRows,y-.011);
      const crest=1-ease(1.646,1.663,y);
      const width=(row[3]+.009)*crest+.001, depth=(row[4]+.008)*crest+.001;
      const part=.55+.15*Math.sin(14*a+u*6)+.10*Math.cos(21*a-u*4);
      ring.push(s.vertex(new T.Vector3(width*c,y,row[2]+depth*h),
        dye(p.hair,p.strand,part*.63),owner));
    }
    rings.push(ring);
  }
  for (let i=0;i<11;i++) {
    for (let j=0;j<36;j++) {
      const k=(j+1)%36;
      s.tri(rings[i][j],rings[i+1][j],rings[i][k]);
      s.tri(rings[i][k],rings[i+1][j],rings[i+1][k]);
    }
  }
}

function humanFace(s, head, p) {
  loft(s,faceRows,head,(t,a,c,h) => dye(p.skin,p.blush,.24*(1-t)+.19*Math.abs(c)**4),
  {plane:xz,sides:28,subdiv:2});
  loft(s,[
    [0,1.458,-.087,.013,.009],[0,1.466,-.096,.017,.011],
    [0,1.476,-.101,.012,.012],[0,1.500,-.091,.009,.010],[0,1.523,-.084,.007,.006],
  ],head,(t) => dye(p.blush,p.skin,.40+.52*t),{plane:xz,sides:14});
  cord(s,head,[[-.024,1.436,-.082],[-.011,1.437,-.088],[0,1.435,-.090],
    [.009,1.437,-.088],[.022,1.436,-.082]],[.0007,.002,.0025,.002,.0007],
  '#ab7668',[0,1,0]);
  const eyes=[];
  for (const side of [-1,1]) {
    const x=(n) => side*n;
    ellipsoid(s,head,[x(.083),1.48,.005],[.012,.029,.018],p.blush,[],12);
    ellipsoid(s,head,[x(.091),1.483,.003],[.004,.014,.009],p.skin,[],10);
    const eye=s.bone('眼',head,[x(.038),1.505,-.084]);
    eyes.push(eye);
    strip(s,[
      [[x(.018),1.504,-.092],[x(.018),1.503,-.092]],
      [[x(.033),1.510,-.088],[x(.033),1.502,-.089]],
      [[x(.046),1.509,-.083],[x(.046),1.503,-.084]],
      [[x(.060),1.508,-.073],[x(.060),1.507,-.073]],
    ],eye,'#59433b');
    cord(s,head,[[x(.017),1.522,-.091],[x(.031),1.528,-.089],[x(.046),1.530,-.082],
      [x(.061),1.525,-.070]],[.0015,.003,.0027,.0006],p.hair,[0,1,0]);
  }
  hairCap(s,head,p);
  for (const side of [-1,1]) {
    const x=(n) => n*side;
    loft(s,[
      [x(.058),1.601,-.056,.024,.034],[x(.077),1.569,-.050,.021,.029],
      [x(.086),1.536,-.037,.015,.021],[x(.088),1.505,-.026,.010,.013],
      [x(.084),1.474,-.020,.005,.006],[x(.081),1.461,-.023,.0007,.001],
    ],head,(t) => dye(p.hair,p.strand,.18+.12*Math.sin(t*4)),{sides:12});
    // 发丝从耳后收向发髻，背面保留梳理方向。
    for (let k=0;k<3;k++) {
      const f=k*.011;
      cord(s,head,[
        [x(.089-f),1.507-f,.039+f],[x(.074-f),1.534,.075+f],
        [x(.047-f),1.570,.098],[x(.020-f*.6),1.612,.089],
        [x(.004),1.637,.074],
      ],[.0008,.0026,.0028,.0023,.0008],dye(p.hair,p.strand,.75-k*.18));
    }
  }
  const bunY=1.681;
  ellipsoid(s,head,[0,bunY,.065],[.062,.063,.057],
    (t,a) => dye(p.hair,p.strand,.25+.19*Math.sin(12*a+t*10)),[.22,0,-.1],24);
  ellipsoid(s,head,[0,bunY-.039,.052],[.057,.015,.047],p.sash,[.20,0,0],18);
  cord(s,head,[[-.105,1.662,.064],[-.033,1.683,.062],[.056,1.701,.061],[.106,1.713,.061]],
    [.0025,.0045,.0045,.003],p.gold,[0,1,0]);
  ellipsoid(s,head,[.108,1.714,.061],[.009,.007,.009],'#b3c5a2',[],12);
  cord(s,head,[[.100,1.710,.062],[.106,1.678,.067],[.108,1.651,.071]],
    [.0017,.0013,.0018],p.gold);
  ellipsoid(s,head,[.108,1.644,.071],[.0055,.008,.0055],p.tie,[],10);
  return eyes;
}

function humanTorso(s, hips, spine, chest, head, p) {
  const bind=(t) => t<.56 ? [hips,spine,ease(.14,.53,t)] : [spine,chest,ease(.55,.80,t)];
  const rows=[
    [0,.787,.008,.143,.109],[0,.837,.008,.147,.099],[0,.918,.007,.130,.088],
    [0,.971,.006,.130,.091],[0,1.043,.006,.142,.100],[0,1.134,.005,.158,.107],
    [0,1.213,.004,.172,.108],[0,1.270,.004,.187,.102],[0,1.310,.004,.196,.090],
    [0,1.338,.002,.154,.075],[0,1.362,0,.095,.056],[0,1.374,0,.059,.050],
  ];
  loft(s,rows,bind,(t,a,c,h) => dye(p.shadow,p.coat,.68+.18*Math.cos(a*4+t*3)+.11*h),
  {plane:xz,sides:32});
  loft(s,[
    [0,1.328,.001,.053,.052],[0,1.373,0,.046,.046],[0,1.406,-.001,.046,.046],
    [0,1.442,-.001,.052,.054],
  ],(t) => [chest,head,ease(.2,.85,t)],p.skin,{plane:xz,sides:20});
  loft(s,[
    [0,1.331,0,.078,.071],[0,1.354,0,.067,.059],[0,1.380,0,.056,.052],
    [0,1.388,0,.054,.050],
  ],chest,(t) => dye(p.paper,p.gold,t>.87 ? .33 : .08),{plane:xz,sides:24});
  // 交领随胸腹分别变形，领口两边的包边有各自的宽度。
  const front=[
    [[-.048,1.378,-.033],[-.081,1.357,-.039]],
    [[-.029,1.337,-.068],[-.061,1.318,-.079]],
    [[-.003,1.276,-.103],[-.033,1.257,-.105]],
    [[.032,1.210,-.109],[.000,1.188,-.110]],
    [[.077,1.130,-.096],[.044,1.107,-.103]],
    [[.115,1.052,-.065],[.089,1.032,-.078]],
    [[.126,.981,-.037],[.109,.958,-.055]],
  ];
  const bindingY=(_,v) => [spine,chest,ease(1.110,1.238,v.y)];
  const silk=([x,y],layer) => {
    const row=atHeight(rows,y);
    return [x,y,row[2]-row[4]*Math.sqrt(Math.max(.04,1-(x/row[3])**2))-layer];
  };
  const insert=[[1.367,.056],[1.340,.053],[1.306,.044],[1.267,.022],[1.238,.001]];
  strip(s,insert.map(([y,w])=>[silk([-w,y],.004),silk([w,y],.004)]),bindingY,p.paper);
  strip(s,front.slice(0,4).map((pair)=>pair.map(([x,y])=>silk([-x,y],.008))),
    bindingY,(_,edge)=>edge ? p.light : p.paper);
  const lapel=front.map((pair)=>pair.map((v)=>silk(v,.011)));
  strip(s,lapel,bindingY,(_,edge) => edge ? p.light : p.paper);
  const edge=lapel.map(([a,b]) => [a,a.map((c,i)=>lerp(c,b[i],.11))]);
  strip(s,edge,bindingY,p.gold);
  loft(s,[
    [0,.914,.007,.134,.094],[0,.925,.007,.135,.095],[0,.952,.007,.133,.095],
    [0,.969,.007,.133,.094],[0,.978,.007,.133,.092],
  ],spine,(t) => t<.15 || t>.88 ? p.gold : p.sash,{plane:xz,sides:32});
}

function humanLeg(s, hips, side, p) {
  const x=side*.081;
  const top=s.bone('大腿',hips,[x,.829,.013]),knee=s.bone('膝',top,[x,.466,-.021]);
  const foot=s.bone('踝',knee,[x,.100,.017]);
  const rows=[
    [x,.831,.013,.076,.082],[x,.750,.006,.080,.081],[x,.619,-.009,.067,.069],
    [x,.478,-.020,.059,.061],[x,.434,-.017,.055,.060],[x,.347,.002,.055,.058],
    [x,.249,.015,.042,.047],[x,.155,.017,.032,.039],[x,.100,.017,.029,.032],
  ];
  loft(s,rows,(t) => [top,knee,ease(.33,.52,t)],
    (t,a,c,h) => dye(p.pleat,p.paper,.37+.16*Math.sin(a*5+t*3)),{sides:16});
  loft(s,[
    [x,.030,.011,.046,.069],[x,.067,.016,.043,.050],[x,.125,.017,.039,.045],
    [x,.184,.019,.039,.044],[x,.194,.018,.038,.043],
  ],(t) => [foot,knee,ease(.22,.7,t)],(t) => t>.87 ? p.edge : p.boot,{plane:xz,sides:16});
  loft(s,[
    [x,.045,.074,.027,.038],[x,.050,.047,.042,.048],[x,.047,-.010,.044,.044],
    [x,.036,-.075,.049,.034],[x,.028,-.118,.039,.025],[x,.027,-.139,.015,.014],
  ],foot,(t,a,c,h) => h<-.44 ? '#403d38' : p.boot,{plane:xy,sides:16});
  return {top,knee,foot,side,a:sagittal(top.rest,knee.rest),b:sagittal(knee.rest,foot.rest)};
}

const skirtRows=[
  [0,.115,.014,.245,.184],[0,.132,.014,.249,.181],[0,.147,.014,.244,.177],
  [0,.173,.014,.242,.176],[0,.251,.014,.232,.165],[0,.403,.012,.216,.151],
  [0,.581,.011,.193,.139],[0,.749,.009,.166,.118],[0,.880,.008,.145,.102],
  [0,.955,.007,.132,.093],
];

function skirtSurface(angle,y,extra=0) {
  const row=atHeight(skirtRows,y);
  const depth=1+.040*Math.cos(angle*14+y*2)*(1-ease(.16,.95,y));
  return [Math.sin(angle)*(row[3]+extra)*depth,y,row[2]+Math.cos(angle)*(row[4]+extra)*depth];
}

function dressBinding(hips,legs) {
  const [left,right]=legs;
  return (_,v) => {
    const side=ease(-.114,.114,v.x);
    if (v.y>.610) {
      const upper=ease(.645,.929,v.y);
      return {nodes:[left.top,right.top,hips],factors:[(1-side)*(1-upper),side*(1-upper),upper]};
    }
    const knee=1-ease(.342,.610,v.y);
    return {nodes:[left.top,right.top,left.knee,right.knee],
      factors:[(1-side)*(1-knee),side*(1-knee),(1-side)*knee,side*knee]};
  };
}

function travelerSkirt(s, binding, p) {
  loft(s,skirtRows,binding,(t,a,c,h,v) => {
    if (v.y<.135) return p.edge;
    if (v.y<.149) return p.gold;
    const pleat=.66+.22*Math.cos((Math.PI/2-a)*14+v.y*2);
    return dye(p.pleat,p.paper,pleat);
  },{plane:xz,sides:72,subdiv:2,shape:(v,t,a,c,h,mid) => {
    const fold=1+.040*Math.cos((Math.PI/2-a)*14+v.y*2)*(1-ease(.16,.95,v.y));
    v.x=mid.x+(v.x-mid.x)*fold;
    v.z=mid.z+(v.z-mid.z)*fold;
    v.y+=.004*Math.cos(8*a)*(1-t)**4;
  }});
  // 外裳在身前开衩，浅色内裙从两幅青绢间露出；背后下摆略长。
  const rings=[];
  const heights=[0,.020,.044,.067,.092,.15,.23,.34,.47,.61,.76,.89,1];
  for (const t of heights) {
    const ring=[];
    for (let j=0;j<=40;j++) {
      const u=j/40, angle=(u*2-1)*lerp(2.24,2.83,t);
      const hem=.296+.156*(Math.abs(angle)/2.42)**1.5+.014*Math.cos(angle*3);
      const y=lerp(hem,.950,t), v=vec(skirtSurface(angle,y,.008));
      let pigment=dye(p.shadow,p.coat,.71+.20*Math.cos(angle*14+y*2));
      if (t<.060 || u<.027 || u>.973) pigment=color(p.edge);
      if ((t>=.060 && t<.086) || (u>=.025 && u<.05) || (u>.95 && u<=.975)) pigment=color(p.gold);
      ring.push(s.vertex(v,pigment,binding(t,v)));
    }
    rings.push(ring);
  }
  for (let i=0;i<rings.length-1;i++) {
    for(let j=0;j<40;j++) {
      s.tri(rings[i][j],rings[i][j+1],rings[i+1][j]);
      s.tri(rings[i][j+1],rings[i+1][j+1],rings[i+1][j]);
    }
  }
  // 衣尾的一枝折柳做成窄绣带，随裙褶与迈步一起移动。
  const leaf=(positions, widths, pigment) => strip(s,positions.map(([a,y],i) =>
    [skirtSurface(a-widths[i],y,.011),skirtSurface(a+widths[i],y,.011)]),binding,pigment);
  leaf([[.86,.423],[.76,.474],[.63,.517],[.52,.561],[.46,.604],[.43,.644]],
    [.013,.012,.012,.010,.008,.002],p.gold);
  for (let i=0;i<4;i++) {
    const a=.52+i*.09,y=.57-i*.034;
    leaf([[a,y],[a+.11,y+.030],[a+.21,y+.040]], [.007,.034,.002],p.light);
    leaf([[a+.02,y-.012],[a-.066,y-.017],[a-.13,y-.011]], [.004,.027,.001],p.gold);
  }
}

function garmentTies(s, spine, p, skirtBinding) {
  const ties=[];
  for (const side of [-1,1]) {
    const x=(n)=>side*n, z=.103;
    ellipsoid(s,spine,[x(.038),.944,z],[.042,.019,.022],p.sash,[0,0,side*.35],14);
    const joint=s.bone('垂带',spine,[x(.030),.934,z]);
    ties.push(joint);
    const rows=[[.031,.942,.106],[.055,.862,.128],[.063,.748,.139],[.047,.635,.159],
      [.063,.523,.170],[.092,.433+side*.035,.180]];
    strip(s,rows.map(([a,y,d],i) => {
      const w=i===rows.length-1 ? .014 : .019;
      return [[x(a)-w,y,d],[x(a)+w,y+.007*side,d+.003]];
    }),(t,v) => t<.18 ? joint : skirtBinding(t,v),
    (t,edge) => dye(side>0 ? p.paper : p.tie,p.gold,edge*.28+t*.12));
  }
  return ties;
}

function humanArm(s, chest, side, p) {
  const x=(n)=>side*n;
  const top=s.bone('肩',chest,[x(.170),1.308,.003]), elbow=s.bone('肘',top,[x(.218),1.071,.009]);
  const wrist=s.bone('腕',elbow,[x(.245),.841,-.016]);
  const rows=[
    [x(.157),1.317,.006,.066,.077],[x(.174),1.288,.007,.079,.087],
    [x(.187),1.227,.009,.075,.081],[x(.204),1.146,.010,.063,.073],
    [x(.218),1.073,.009,.062,.071],[x(.226),1.007,.002,.071,.077],
    [x(.235),.938,-.006,.080,.090],[x(.241),.895,-.012,.084,.099],
    [x(.243),.882,-.014,.084,.101],[x(.244),.870,-.015,.082,.098],
    [x(.244),.875,-.015,.064,.079],[x(.244),.884,-.014,.040,.052],
  ];
  loft(s,rows,(t) => [top,elbow,ease(.26,.45,t)],(t,a,c,h) => {
    if (t>.835) return p.shadow;
    if (t>.775) return p.edge;
    if (t>.715) return p.gold;
    return dye(p.shadow,p.coat,.72+.19*Math.cos(5*a+5*t));
  },{sides:24,subdiv:2});
  loft(s,[
    [x(.239),.914,-.010,.042,.052],[x(.243),.870,-.016,.038,.047],
    [x(.245),.850,-.018,.035,.043],[x(.245),.839,-.018,.034,.041],
  ],elbow,(t)=>t>.80 ? p.gold : p.paper,{sides:18});
  loft(s,[
    [x(.245),.858,-.017,.022,.023],[x(.245),.833,-.018,.023,.020],
    [x(.246),.807,-.023,.030,.019],[x(.246),.787,-.025,.029,.016],
    [x(.246),.777,-.025,.024,.013],
  ],wrist,(t) => dye(p.skin,p.blush,.18*t),{sides:16});
  const finger=s.bone('食指',wrist,[x(.226),.790,-.028]);
  const offsets=[-.020,-.006,.008,.021], lengths=[.052,.054,.050,.040];
  for(let i=0;i<4;i++) {
    const rootX=x(.246+offsets[i]), y=.790-.003*Math.abs(i-1);
    const length=lengths[i], radius=i===3 ? .0065 : .0074;
    const z=-.030+i*.002;
    const digit=i===0 ? finger : wrist;
    loft(s,[
      [rootX,y,z,radius*1.13,radius*1.22],
      [rootX,y-length*.43,z+.001,radius,radius],
      [rootX,y-length*.74,z+.001,radius*.86,radius*.88],
      [rootX,y-length,z+.001,radius*.38,radius*.45],
    ],digit,p.skin,{sides:9,subdiv:2});
  }
  cord(s,wrist,[[x(.226),.815,-.025],[x(.216),.800,-.035],[x(.211),.782,-.038],
    [x(.214),.772,-.037]],[.011,.010,.008,.005],p.skin);
  return {top,elbow,wrist,side,
    upperDir:elbow.rest.clone().sub(top.rest).normalize(),lowerDir:wrist.rest.clone().sub(elbow.rest).normalize()};
}

const downAxis=unit([0,-1,0]);
const forearmQ=new T.Quaternion(), wristQ=new T.Quaternion();
const upperInverse=new T.Quaternion(), localDirection=new T.Vector3();
function poseArm(arm, upper, lower, hand=lower) {
  arm.top.quaternion.setFromUnitVectors(arm.upperDir,upper.normalize());
  upperInverse.copy(arm.top.quaternion).invert();
  localDirection.copy(lower).normalize().applyQuaternion(upperInverse);
  arm.elbow.quaternion.setFromUnitVectors(arm.lowerDir,localDirection);
  forearmQ.multiplyQuaternions(arm.top.quaternion,arm.elbow.quaternion).invert();
  wristQ.setFromUnitVectors(downAxis,hand.normalize());
  arm.wrist.quaternion.multiplyQuaternions(forearmQ,wristQ);
}

export function createTraveler() {
  const p=jadeDress;
  const s=sculpture('青衣旅人');
  const hips=s.bone('腰胯',null,[0,.829,.013]), spine=s.bone('腰背',hips,[0,.963,.005]);
  const chest=s.bone('肩背',spine,[0,1.218,.004]), head=s.bone('头',chest,[0,1.385,0]);
  const legs=[-1,1].map((side) => humanLeg(s,hips,side,p));
  const skirtBinding=dressBinding(hips,legs);
  travelerSkirt(s,skirtBinding,p);
  humanTorso(s,hips,spine,chest,head,p);
  const eyes=humanFace(s,head,p);
  const arms=[-1,1].map((side)=>humanArm(s,chest,side,p));
  const ties=garmentTies(s,spine,p,skirtBinding);
  const root=s.finish();
  let phase=0;
  const upper=new T.Vector3(), lower=new T.Vector3();
  function update({time=0,delta=0,speed=0,wake=1}={}) {
    const blink=Math.pow(Math.max(0,Math.cos(time*1.36+1.6)),115);
    const w=clamp(wake,0,1), sit=ease(.035,.53,w), stand=ease(.43,1,w), lying=1-sit;
    const pace=ease(.03,1.62,Math.abs(speed))*stand;
    phase=(phase+Math.max(0,delta)*(4.8+Math.abs(speed)*2.0))%tau;
    const bob=pace*(.004-.016*Math.cos(phase*2));
    const tilt=1.49*lying+.12*sit*(1-stand);
    hips.position.set(.035*(1-stand),.217+.21*sit+.402*stand+bob,.013+.06*sit*(1-stand));
    hips.rotation.set(tilt,pace*.042*Math.sin(phase),-.115*lying+pace*.017*Math.cos(phase));
    spine.rotation.set(-.18*Math.sin(Math.PI*sit)+.14*sit*(1-stand),.055*lying, .035*lying);
    chest.rotation.set(-.22*Math.sin(Math.PI*sit)-.055*(1-stand),
      -.06*pace*Math.sin(phase),.022*Math.sin(time*1.13));
    head.rotation.set(-.21*(1-stand)+.033*Math.sin(time*.94)-.024*pace*Math.cos(phase*2),
      -.35*lying+.06*Math.sin(time*.63),.045*lying);
    for (const leg of legs) {
      const step=phase+(leg.side>0 ? Math.PI : 0), swing=Math.max(0,-Math.cos(step));
      const sleepingZ=leg.side>0 ? -.655 : -.681, sittingZ=leg.side>0 ? -.445 : -.374;
      const goalZ=lerp(lerp(sleepingZ,sittingZ,sit),leg.foot.rest.z,stand)+.202*pace*Math.sin(step);
      const goalY=.105+.026*lying+.115*swing*swing*pace;
      const [a,b]=solveLeg(leg,hips.position.y-goalY,hips.position.z-goalZ,1);
      leg.top.rotation.x=a-tilt;
      leg.knee.rotation.x=b-a;
      leg.foot.rotation.x=-b+.72*lying+.24*pace*swing;
    }
    for (const arm of arms) {
      const side=arm.side, swing=Math.sin(phase+(side>0 ? Math.PI : 0))*pace;
      upper.set(side*(.19+.07*lying+.25*sit*(1-stand)),-1,-.07-.48*swing+.43*lying);
      lower.set(side*(-.10-.12*lying),-.94,-.24-.46*swing-.32*lying);
      if (side<0) {
        upper.z+=.52*sit*(1-stand);
        lower.x-=.29*sit*(1-stand); lower.z+=.42*sit*(1-stand);
      }
      poseArm(arm,upper,lower);
    }
    ties.forEach((tie,i) => tie.rotation.set(-.025*Math.sin(time*1.2+i)-pace*(.09+.06*Math.cos(phase+i)),
      0,.035*Math.sin(time*1.1+i)+pace*.065*Math.sin(phase+i*1.5)));
    eyes.forEach((eye)=>{eye.scale.y=.06+.94*ease(.10,.42,w)*(1-.92*blink);});
  }
  update();
  return {root,update};
}

