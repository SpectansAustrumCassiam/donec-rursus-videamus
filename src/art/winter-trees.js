import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadTrackedTexture } from './source-gltf.js';

// Sakura Fantasy cedar/black pine: branchlets extend in a spiral and photo
// sprays roll around the supporting branch. The scans in the atlas are CC0.
const up = new T.Vector3(0, 1, 0);
const spiral = 2.39996;
function sequence(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function spruceGeometry(cedar, detail) {
  const random = sequence(cedar ? 1905 : 8117);
  const positions = [], uvs = [], colors = [], indices = [], sticks = [];
  const count = 16 + 9 * detail;
  let azimuth = random() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const t = i / count, height = .18 + t * .79;
    const reach = (.25 - .21*t) * (.85 + random()*.30) * (cedar ? .78 : 1);
    azimuth += spiral + (random() - .5) * .24;
    const branch = new T.Vector3(Math.cos(azimuth), -.13 + t*.30, Math.sin(azimuth)).normalize();
    if (detail > 0) {
      const stick = new T.CylinderGeometry(.0011, .0067*(1-t)+.001, reach, 4, 1);
      stick.applyQuaternion(new T.Quaternion().setFromUnitVectors(up, branch));
      const mid = branch.clone().multiplyScalar(reach*.5);
      stick.translate(mid.x, mid.y+height, mid.z);
      sticks.push(stick);
    }
    for (let j = 0; j < 3 + detail; j++) {
      const station = reach * (j + .3) / (3 + detail);
      const origin = branch.clone().multiplyScalar(station).addScaledVector(up, height);
      for (const roll of [-.64, .17, .68]) {
        const axis = branch.clone().applyAxisAngle(up, (random()-.5)*1.4);
        const across = up.clone().addScaledVector(axis, -axis.dot(up)).normalize().applyAxisAngle(axis, roll);
        const cell = (cedar ? 2 : 0) + (random() < .52 ? 0 : 1);
        const size = (reach*.61 + .042) * (.82 + random()*.38), index = positions.length / 3;
        for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
          const y = (v - (cedar ? .71 : .20)) * size;
          const p = origin.clone().addScaledVector(axis, (u-.04)*size*1.95).addScaledVector(across,y);
          positions.push(p.x,p.y,p.z);
          uvs.push((cell%2)*.5 + .002 + u*.496, Math.floor(cell/2)*.5 + .002 + v*.496);
          const tint = .74 + t*.14 + j*.027 + v*.08;
          colors.push(tint,tint,tint);
        }
        indices.push(index,index+1,index+2,index,index+2,index+3);
      }
    }
  }
  const foliage = new T.BufferGeometry();
  foliage.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  foliage.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  foliage.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  foliage.setIndex(indices);
  foliage.computeVertexNormals();
  const stem = new T.CylinderGeometry(.003,.020,1.0,6,5);
  stem.translate(0,.48,0);
  const wood = mergeGeometries([stem,...sticks]);
  for (const geometry of [stem,...sticks]) geometry.dispose();
  return { foliage, wood };
}

function addSnow(material, amount, leaf) {
  material.customProgramCacheKey = () => leaf ? 'winter-conifer-needles' : 'winter-conifer-bark';
  material.onBeforeCompile = shader => {
    shader.uniforms.branchSnow = { value: amount };
    shader.vertexShader = 'varying vec3 crownNormal;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>',
      '#include <defaultnormal_vertex>\n crownNormal = inverseTransformDirection(transformedNormal, viewMatrix);');
    shader.fragmentShader = 'varying vec3 crownNormal; uniform float branchSnow;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float top = normalize(crownNormal).y;
      float snow = smoothstep(.28,.88,top) * branchSnow;
      ${leaf ? 'snow *= smoothstep(.19,.68, diffuseColor.g + .20);' : ''}
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.73,.82,.88), snow);
    `);
  };
}

export function addWinterConifers(scene, ground) {
  const { texture: atlas } = loadTrackedTexture(
    import.meta.env.BASE_URL + 'textures/winter/conifer-atlas.webp',
    '雪松贴图',
    (tex) => { tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4; },
  );
  const needles = new T.MeshStandardMaterial({ map: atlas, alphaTest: .42, roughness: .89, color: 0x809591,
    vertexColors: true, side: T.DoubleSide, alphaToCoverage: true });
  const bark = new T.MeshStandardMaterial({ color: 0x5a5a57, roughness: .95 });
  addSnow(needles, 1, true);
  addSnow(bark, .9, false);

  const placements = [
    [8.3,-17.6,6.4],[11.9,-22.1,7.9],[8.1,-28.4,5.7],[15.2,-28,9.1],
    [12.7,-34,7.5],[6.6,-36.7,5.1],[9.8,-40,6.2],[17.7,-38,7.3],
    [6.3,-47,5.3],[11.1,-47,7.4],[14.7,-46,8.2],[21.2,-44,7.7],
  ];
  const transform = new T.Object3D();
  const random = sequence(2732);
  for (let kind = 0; kind < 2; kind++) {
    const trees = placements.filter((_,i)=>i%2===kind);
    const {wood,foliage} = spruceGeometry(kind === 1, 1);
    const rotations = trees.map(() => random() * Math.PI * 2);
    for (const [geo,mat] of [[wood,bark],[foliage,needles]]) {
      const batch = new T.InstancedMesh(geo,mat,trees.length);
      trees.forEach(([x,z,h],i)=>{
        transform.position.set(x,ground(x,z)-.06,z);
        transform.rotation.set(0,rotations[i],0);
        transform.scale.setScalar(h);
        transform.updateMatrix();
        batch.setMatrixAt(i,transform.matrix);
      });
      batch.computeBoundingSphere();
      batch.receiveShadow = true;
      scene.add(batch);
    }
  }
  return placements.map(([x,z])=>({x,z,radius:.27}));
}
