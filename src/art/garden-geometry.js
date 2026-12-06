import * as T from 'three';

export const TAU = Math.PI * 2;
export const clamp = T.MathUtils.clamp;
export const lerp = T.MathUtils.lerp;
export const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b);

export function randomSource(initial) {
  let state = initial >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const colors = new Map();
export function ink(value, brightness = 1) {
  if (Array.isArray(value)) {
    return brightness === 1 ? value : value.map(channel => channel * brightness);
  }
  let color = colors.get(value);
  if (!color) {
    color = new T.Color(value).toArray();
    colors.set(value, color);
  }
  return brightness === 1 ? color : color.map(channel => channel * brightness);
}

export function mixInk(a, b, t) {
  const c = ink(a), d = ink(b);
  return [lerp(c[0], d[0], t), lerp(c[1], d[1], t), lerp(c[2], d[2], t)];
}

// 同材质的瓦、木构、树枝和叶片各自合批。共享顶点的曲面保留柔和法线。
export class GardenBatch {
  constructor() {
    this.positions = [];
    this.colors = [];
    this.indices = [];
  }

  point(p, color) {
    const i = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    const c = ink(color);
    this.colors.push(c[0], c[1], c[2]);
    return i;
  }

  tri(a, b, c, colorA, colorB = colorA, colorC = colorA) {
    const i = this.point(a, colorA);
    this.point(b, colorB);
    this.point(c, colorC);
    this.indices.push(i, i + 1, i + 2);
  }

  quad(a, b, c, d, colorA, colorB = colorA, colorC = colorA, colorD = colorA) {
    const i = this.point(a, colorA);
    this.point(b, colorB);
    this.point(c, colorC);
    this.point(d, colorD);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  box(x, y, z, w, h, d, color, angle = 0) {
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const p = (xx, yy, zz) => [x + xx * cs - zz * sn, y + yy, z + xx * sn + zz * cs];
    const a = w * 0.5, b = h * 0.5, c = d * 0.5;
    const v = [p(-a,-b,-c), p(a,-b,-c), p(a,-b,c), p(-a,-b,c),
      p(-a,b,-c), p(a,b,-c), p(a,b,c), p(-a,b,c)];
    for (const [i, j, k, l] of [[0,1,2,3],[7,6,5,4],[1,0,4,5],[2,1,5,6],[3,2,6,7],[0,3,7,4]]) {
      this.quad(v[i], v[j], v[k], v[l], color);
    }
  }

  beam(a, b, w, h, color) {
    const axis = new T.Vector3(b[0]-a[0], b[1]-a[1], b[2]-a[2]).normalize();
    const right = new T.Vector3(-axis.z, 0, axis.x);
    if (right.lengthSq() < 0.00001) right.set(1,0,0);
    right.normalize();
    const up = right.clone().cross(axis).normalize();
    const ring = end => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j]) => [
      end[0] + right.x*i*w/2 + up.x*j*h/2, end[1] + up.y*j*h/2,
      end[2] + right.z*i*w/2 + up.z*j*h/2,
    ]);
    const s = ring(a), e = ring(b);
    for (let k=0; k<4; k++) {
      const next = (k+1)%4;
      this.quad(s[k], e[k], e[next], s[next], color);
    }
    this.quad(s[0],s[1],s[2],s[3],color);
    this.quad(e[3],e[2],e[1],e[0],color);
  }

  tube(points, radii, color, sides = 7) {
    const start = this.positions.length/3;
    const axis = new T.Vector3();
    const across = new T.Vector3(), up = new T.Vector3();
    let ref;
    for (let j=0; j<points.length; j++) {
      const prev = points[Math.max(0,j-1)], next = points[Math.min(points.length-1,j+1)];
      axis.set(next[0]-prev[0], next[1]-prev[1], next[2]-prev[2]).normalize();
      if (!ref) ref = Math.abs(axis.z) > 0.8 ? new T.Vector3(1,0,0) : new T.Vector3(0,0,1);
      across.crossVectors(axis, ref).normalize();
      if (across.lengthSq()<0.01) across.set(1,0,0);
      up.crossVectors(axis, across).normalize();
      const r = typeof radii === 'number' ? radii : radii[j];
      const p = points[j];
      for (let k=0; k<sides; k++) {
        const angle = TAU*k/sides, u = Math.cos(angle)*r, v = Math.sin(angle)*r;
        this.point([p[0]+u*across.x+v*up.x, p[1]+u*across.y+v*up.y,
          p[2]+u*across.z+v*up.z], color);
        if (!j) continue;
        const a = start+(j-1)*sides+k, b = start+(j-1)*sides+(k+1)%sides;
        this.indices.push(a,b,b+sides,a,b+sides,a+sides);
      }
    }
    for (let k=1; k<sides-1; k++) {
      const end = start+(points.length-1)*sides;
      this.indices.push(start,start+k+1,start+k,end,end+k,end+k+1);
    }
  }

  rod(a, b, r, color, sides = 7) { this.tube([a,b], r, color, sides); }

  surface(uCount, vCount, sample, paint) {
    const start = this.positions.length/3;
    for (let j=0; j<=vCount; j++) {
      for (let i=0; i<=uCount; i++) {
        const u = i/uCount, v = j/vCount;
        this.point(sample(u,v), typeof paint === 'function' ? paint(u,v) : paint);
        if (!i || !j) continue;
        const d = start+j*(uCount+1)+i;
        this.indices.push(d-uCount-2,d-1,d,d-uCount-2,d,d-uCount-1);
      }
    }
  }

  geometry() {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  mesh(scene, name, material, cast = true, receive = true) {
    if (!this.indices.length) return null;
    const mesh = new T.Mesh(this.geometry(), material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    scene.add(mesh);
    return mesh;
  }
}

export function matte() {
  return new T.MeshStandardMaterial({vertexColors:true, roughness:0.96, side:T.DoubleSide});
}

// 在世界坐标中取样使相邻墙面、石板及地表的颜料颗粒能够接续。
export const noiseGLSL = `
float gardenHash(vec2 p) {
  vec3 t = fract(vec3(p.xyx) * vec3(.1031,.11369,.13787));
  t += dot(t,t.yzx+19.19);
  return fract((t.x+t.y)*t.z);
}
float gardenNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  return mix(mix(gardenHash(i),gardenHash(i+vec2(1.,0.)),f.x),
             mix(gardenHash(i+vec2(0.,1.)),gardenHash(i+1.),f.x),f.y);
}`;

export function grainMaterial(kind) {
  const mat = matte();
  mat.customProgramCacheKey = () => 'garden-surface-'+kind;
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 gardenPosition;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n gardenPosition = position;');
    const common = kind === 'plaster' ? `
      vec2 p = vec2(gardenPosition.x + gardenPosition.z, gardenPosition.y);
      float wash = gardenNoise(p*vec2(2.1,0.9))*.55+gardenNoise(p*5.1)*.28+gardenNoise(p*14.)*.17;
      float rain = gardenNoise(p*vec2(29.,1.8));
      float wet = (1.-smoothstep(.16,.83+.27*wash,gardenPosition.y))*(.22+.49*wash);
      diffuseColor.rgb *= 1.+(wash-.5)*.1+(rain-.5)*.035;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(.52,.57,.40),wet);
    ` : `
      vec2 p = gardenPosition.xz + gardenPosition.y*vec2(.64,.32);
      float wash = gardenNoise(p*1.65)*.5+gardenNoise(p*5.8)*.31+gardenNoise(p*17.0)*.19;
      diffuseColor.rgb *= .84+.30*wash+(gardenNoise(p*41.)-.5)*.052;
    `;
    shader.fragmentShader = 'varying vec3 gardenPosition;\n'+noiseGLSL+'\n'+shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\n'+common);
  };
  return mat;
}
