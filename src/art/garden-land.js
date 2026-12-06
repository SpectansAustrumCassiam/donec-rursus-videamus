import * as T from 'three';
import { GardenBatch, TAU, clamp, grainMaterial, ink, lerp, matte, mixInk, noiseGLSL, randomSource, smooth } from './garden-geometry.js';

export const pond = {x:4.15, z:-9.85, rx:3.0, rz:4.05, level:0.028};
export const pavilion = {x:7.2, z:-12.35, floor:0.43};
export const bridge = {x1:0.55, x2:5.52, z:-12.35, width:1.28};
export const cloister = [[-5.30,-3.14],[-6.62,-5.45],[-6.62,-10.85],[-5.52,-14.32],[-3.13,-16.38]];
export const FRONT = -2, BACK = -19, WEST = -10.35, EAST = 11.05;

const mainNodes = [[.12,19],[-.38,14],[.01,9.1],[.52,6.1],[.06,3.6],[-.43,1.5],[0,-2],
  [-.58,-4.4],[-.92,-6.9],[-.54,-9.8],[.08,-12.5],[-.08,-14.65],[.38,-16.75],[0,-19],[0,-21.8]];

function sampleNodes(nodes) {
  const curve = new T.CatmullRomCurve3(nodes.map(([x,z]) => new T.Vector3(x,0,z)),false,'centripetal');
  return curve.getSpacedPoints(Math.ceil(curve.getLength()/.24)).map(v => [v.x,v.z]);
}
const mainSamples = sampleNodes(mainNodes);
const spurNodes = [
  [[-.65,-5.25],[-2.20,-5.72],[-4.08,-6.8],[-6.62,-7.12]],
  [[.00,-12.5],[.68,-12.35],[1.12,-12.35]],
  [[.16,-16.28],[-1.14,-16.83],[-3.13,-16.38]],
  [[8.64,-12.4],[9.55,-12.85],[9.19,-15.7],[6.9,-16.8],[3.80,-16.2],[.25,-16.70]],
];
const spurSamples = spurNodes.map(sampleNodes);

export function mainPathX(z) {
  let lo=0, hi=mainSamples.length-1;
  while (hi-lo>1) {
    const mid=(lo+hi)>>1;
    if (z>mainSamples[mid][1]) hi=mid;
    else lo=mid;
  }
  const a=mainSamples[lo], b=mainSamples[hi];
  return lerp(a[0],b[0],clamp((z-a[1])/(b[1]-a[1]),0,1));
}

function distanceToLine(x,z,samples) {
  let shortest=Infinity;
  for (let i=1; i<samples.length; i++) {
    const p=samples[i-1], q=samples[i], dx=q[0]-p[0], dz=q[1]-p[1];
    const u=clamp(((x-p[0])*dx+(z-p[1])*dz)/(dx*dx+dz*dz),0,1);
    shortest=Math.min(shortest,(x-p[0]-dx*u)**2+(z-p[1]-dz*u)**2);
  }
  return Math.sqrt(shortest);
}
export function clearPath(x,z) {
  let dist = Math.abs(x-mainPathX(z)) - (.83+.11*smooth(-2,8,z));
  if (z<-.7) {
    for (const nodes of spurNodes) dist=Math.min(dist,distanceToLine(x,z,nodes)-.54);
    dist=Math.min(dist,distanceToLine(x,z,cloister)-.91);
  }
  return lerp(dist, 2, smooth(4.3, 7.8, z));
}

export function pondRadius(a) {
  return 1+.105*Math.sin(3*a+.35)+.064*Math.cos(5*a-.45)+.043*Math.sin(2*a-.8);
}
export function pondDistance(x,z) {
  const dx=(x-pond.x)/pond.rx, dz=(z-pond.z)/pond.rz;
  return Math.hypot(dx,dz)/pondRadius(Math.atan2(dz,dx));
}
export function pondEdge(a,r=1) {
  const n=pondRadius(a)*r;
  return [pond.x+Math.cos(a)*n*pond.rx,pond.z+Math.sin(a)*n*pond.rz];
}
function mound(x,z,cx,cz,rx,rz,height) {
  return height*Math.exp(-(((x-cx)/rx)**2+((z-cz)/rz)**2));
}
export function terrain(x,z) {
  const out=smooth(-2.5,1.6,z);
  const ground=.143+.031*Math.sin(x*.78+.6)*Math.sin(z*.64)+.024*Math.sin(x*.47-z*1.04);
  const meadow=.085+.08*Math.sin(x*.37+z*.41)+.08*Math.cos(z*.46-x*.19)
    +mound(x,z,-7.4,8.5,4.7,5.1,.96)+mound(x,z,7.85,7.25,5.45,5.15,.76)
    +mound(x,z,-13.2,14.5,5.5,4,.8)+mound(x,z,15.7,15,6,6,1.08);
  let y=lerp(ground,meadow,out);
  const lateral=smooth(.6,3.1,Math.abs(x-mainPathX(z)));
  y=lerp(lerp(.135,.105+.055*Math.cos(z*.4),out),y,lateral);
  if (z<-.4 && x>-1 && x<10 && z>-17) {
    const r=pondDistance(x,z);
    y=lerp(-.50+.23*Math.min(1,r*r),y,smooth(.82,1.14,r));
  }
  return y;
}
export function bridgeHeight(x) {
  const u=clamp((x-bridge.x1)/(bridge.x2-bridge.x1),0,1);
  return lerp(.17,pavilion.floor,u)+.36*Math.sin(Math.PI*u);
}
export function onBridge(x,z,margin=0) {
  return x>=bridge.x1-margin && x<=bridge.x2+margin && Math.abs(z-bridge.z)<bridge.width/2+margin;
}
export function ground(x,z) {
  if (onBridge(x,z,.04)) return bridgeHeight(x);
  const px=Math.abs(x-pavilion.x), pz=Math.abs(z-pavilion.z);
  if (px<1.82 && pz<1.82) return pavilion.floor;
  if (px<2.08 && pz<1.15) return .286;
  if (distanceToLine(x,z,cloister)<.86) return .247;
  return terrain(x,z)+.047;
}

function skyAndHills(scene) {
  const sun=new T.Vector3(-.55,.64,.38).normalize();
  scene.background=new T.Color('#d5e2d5');
  scene.fog=new T.Fog('#cadbd1',21,96);
  const sky=new T.Mesh(new T.SphereGeometry(260,36,22),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{sun:{value:sun},horizon:{value:new T.Color('#e4e9da')},
      upper:{value:new T.Color('#80afbd')}, cloud:{value:new T.Color('#f4efdd')}},
    vertexShader:`varying vec3 direction;
      void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:noiseGLSL+`
      varying vec3 direction; uniform vec3 sun,horizon,upper,cloud;
      void main(){
        vec3 d=normalize(direction), c=mix(horizon,upper,smoothstep(-.045,.82,d.y));
        vec2 uv=d.xz/max(.17,d.y+.14);
        float mist=gardenNoise(uv*vec2(.86,2.5))*.52+gardenNoise(uv*vec2(1.9,4.))* .30+gardenNoise(uv*6.)*.18;
        c=mix(c,cloud,smoothstep(.39,.77,mist)*.60*smoothstep(.055,.35,d.y));
        float dotSun=max(0.,dot(d,sun));
        c=mix(c,cloud,.48*pow(dotSun,16.));
        c=mix(c,vec3(1.,.96,.79),.72*smoothstep(.9981,.9994,dotSun));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  }));
  sky.name='薄云晨空';
  sky.renderOrder=-5;
  scene.add(sky);

  const hills=new GardenBatch(), trees=new GardenBatch();
  const layers=[
    [135,15,31,'#a7c0bf','#d4e0d4',.86],
    [101,9,24.8,'#89aaa9','#c5d6c7',2.72],
    [74,5,18.8,'#709696','#b3c9b8',1.77],
    [54,2.5,10.8,'#668a80','#a1bba4',4.56],
    [42,1.4,5.7,'#698d75','#9ab395',3.42],
  ];
  const rand=randomSource(53243);
  for (const [radius,base,amplitude,dark,light,phase] of layers) {
    const lumps=Array.from({length:25},(_,k)=>[k*TAU/25+(rand()-.5)*.19,.048+rand()*.21,.15+rand()*.8]);
    const crest=a=>{
      let peak=0;
      for (const [center,spread,amount] of lumps) {
        const distance=Math.atan2(Math.sin(a-center),Math.cos(a-center))/spread;
        peak+=amount*Math.exp(-distance*distance);
      }
      const serration=.023*Math.sin(a*37+phase)+.015*Math.sin(a*63-phase);
      return base+amplitude*(.20+.54*peak+.13*Math.sin(4*a+phase)+serration);
    };
    const contours=Array.from({length:241},(_,i)=>{
      const a=i/240*TAU, h=crest(a), r=radius*(1+.043*Math.sin(5*a+phase));
      return {a,h,r};
    });
    for (let j=0;j<contours.length-1;j++) {
      const a=contours[j],b=contours[j+1];
      const point=(v,u)=>[Math.sin(v.a)*(v.r-5.1*(1-u)),lerp(-1.4,v.h,u),
        -Math.cos(v.a)*(v.r-5.1*(1-u))];
      const color=(v,u)=>{
        // 山脚的湿岚提亮，重叠山脊向阳处留一道淡青的笔锋。
        const fold=.14*Math.sin(17*v.a+phase+u*2)+.10*Math.sin(34*v.a-u*4);
        return mixInk(dark,light,clamp(.84-.64*u+fold*u,.13,.95));
      };
      for (let band=0;band<6;band++) {
        const u=band/6,v=(band+1)/6;
        hills.quad(point(a,u),point(b,u),point(b,v),point(a,v),
          color(a,u),color(b,u),color(b,v),color(a,v));
      }
      if (radius>56) continue;
      for (let k=0; k<4;k++) {
        const t=(k+rand())/4, angle=lerp(a.a,b.a,t);
        const r=lerp(a.r,b.r,t), y=lerp(a.h,b.h,t)-.10;
        const x=Math.sin(angle)*r,z=-Math.cos(angle)*r,h=.18+rand()*.68,w=h*(.20+rand()*.21);
        trees.tri([x-Math.cos(angle)*w,y,z-Math.sin(angle)*w],
          [x+Math.cos(angle)*w,y,z+Math.sin(angle)*w],[x,y+h,z],color(a,1));
      }
    }
  }
  const landscapeMat=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,fog:false});
  hills.mesh(scene,'层层山岚',landscapeMat,false,false);
  trees.mesh(scene,'远山杂树',landscapeMat,false,false);
  const light=new T.DirectionalLight('#ffefd0',2.27);
  light.position.set(-14,17,10);
  light.target.position.set(0,0,-3);
  light.castShadow=true;
  light.shadow.mapSize.set(1024,1024);
  Object.assign(light.shadow.camera,{left:-17,right:17,top:20,bottom:-20,near:.5,far:61});
  light.shadow.normalBias=.028;
  light.shadow.bias=-.00043;
  scene.add(light,light.target,new T.HemisphereLight('#e3f2f0','#a2b28c',1.55));
}

function addEarth(scene) {
  const land=new GardenBatch(), size=112;
  const sample=(u,v)=>{const x=lerp(-34,34,u), z=lerp(-32,32,v);return [x,terrain(x,z),z];};
  const shade=(u,v)=>{
    const x=lerp(-34,34,u), z=lerp(-32,32,v);
    const field=.49+.21*Math.sin(.86*x-.51*z)+.14*Math.sin(x*.74+z*1.23)+.12*Math.cos(z*2.2-x);
    let c=z>-2 ? mixInk('#477856','#98ad68',field) : mixInk('#466d53','#81966d',field);
    const bank=pondDistance(x,z);
    if (bank<1.22) c=mixInk('#526658',c,smooth(.93,1.21,bank));
    const track=clearPath(x,z);
    if (track<.64) c=mixInk(mixInk('#646c52','#878d66',field),c,smooth(-.22,.61,track));
    return c;
  };
  land.surface(size,size,sample,shade);
  land.mesh(scene,'起伏的草坡与苔岸',grainMaterial('earth'),false,true);
}

// 每块石板依两侧相邻断面裁切，留出细窄苔缝，路径转弯时仍能连续铺设。
function pave(batch,samples,width,rand) {
  const total=(samples.length-1)*.24;
  function at(s,t) {
    const pos=clamp(s/total,0,1)*(samples.length-1);
    const i=Math.min(Math.floor(pos),samples.length-2), f=pos-i;
    const a=samples[i],b=samples[i+1],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz);
    const x=lerp(a[0],b[0],f)-dz/l*t, z=lerp(a[1],b[1],f)+dx/l*t;
    return [x,terrain(x,z)+.052,z];
  }
  const palette=['#a7af98','#a0a692','#919e91','#bac1a7','#a6aaa0','#a3ab95','#949f90'];
  const station=(s,n)=>Array.from({length:n+1},(_,i)=>at(s+(rand()-.5)*.16,
    lerp(-width,width,i/n)+(i===0 || i===n ? (rand()-.5)*.13 : (rand()-.5)*.28)));
  let s=0,old=station(0,2);
  while (s<total-.1) {
    const next=Math.min(total,s+.46+rand()*.35);
    const n=rand()<.25 && width>.7 ? 3 : 2;
    const end=station(next,n);
    const interpolate=(row,t)=>{
      const p=clamp(t,0,1)*(row.length-1),i=Math.min(Math.floor(p),row.length-2);
      return row[i].map((v,k)=>lerp(v,row[i+1][k],p-i));
    };
    for (let j=0;j<n;j++) {
      const corners=[interpolate(old,j/n),interpolate(end,j/n),interpolate(end,(j+1)/n),interpolate(old,(j+1)/n)];
      const center=corners.reduce((sum,p)=>sum.map((v,k)=>v+p[k]/4),[0,0,0]);
      const stone=ink(palette[Math.floor(rand()*palette.length)],.90+rand()*.13);
      const top=[];
      for (let k=0;k<4;k++) {
        const a=corners[k],b=corners[(k+1)%4],c=corners[(k+3)%4];
        const cut=.035+rand()*.085;
        top.push(a.map((v,t)=>lerp(lerp(v,c[t],cut),center[t],.022)));
        top.push(a.map((v,t)=>lerp(lerp(v,b[t],cut),center[t],.022)));
      }
      const centerPoint=batch.point([center[0],center[1]+.008,center[2]],ink(stone,1.015));
      const indices=top.map(p=>batch.point(p,ink(stone,.955+rand()*.062)));
      for (let k=0;k<top.length;k++) {
        const a=top[k],b=top[(k+1)%top.length];
        batch.indices.push(centerPoint,indices[k],indices[(k+1)%top.length]);
        batch.quad(a,[a[0],a[1]-.047,a[2]],[b[0],b[1]-.047,b[2]],b,ink(stone,.72));
      }
    }
    s=next;
    old=end;
  }
}

function addPond(scene,time) {
  const surface=new GardenBatch();
  for (let s=0;s<96;s++) {
    const a=s/96*TAU,b=(s+1)/96*TAU;
    const v=pondEdge(a,1.13), w=pondEdge(b,1.13);
    surface.tri([pond.x,pond.level,pond.z],[w[0],pond.level,w[1]],[v[0],pond.level,v[1]],'#ffffff');
  }
  const material=new T.ShaderMaterial({
    uniforms:{time,sage:{value:new T.Color('#638e7b')},sky:{value:new T.Color('#bbd7cc')},
      reflected:{value:new T.Color('#3f6659')},foam:{value:new T.Color('#cadaaf')}},
    vertexShader:`varying vec3 spot;void main(){spot=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:noiseGLSL+`
      varying vec3 spot;uniform float time;uniform vec3 sage,sky,reflected,foam;
      void main(){
        vec2 q=spot.xz;vec3 view=normalize(cameraPosition-spot);
        float wave=sin(q.y*12.+q.x*2.1+time*1.2+sin(q.x*3.7))*.016+
          sin(q.y*23.-q.x*3.8-time*.78)*.009;
        float crosswave=sin(q.x*5.+time*.66+q.y*1.5)*.012;
        vec3 ray=reflect(-view,normalize(vec3(crosswave,1.,wave)));
        float d=length((q-vec2(4.15,-9.85))/vec2(3.,4.05));
        float skyWeight=smoothstep(-.01,.56,ray.y);
        vec3 reflection=mix(reflected,sky,skyWeight);
        float bankZ=ray.z>0.?-5.3:-14.5;
        float hit=clamp((bankZ-q.y)/(abs(ray.z)<.001?.001:ray.z),0.,94.);
        vec2 bank=vec2(spot.x+ray.x*hit,spot.y+ray.y*hit);
        float leafline=1.9+1.5*gardenNoise(vec2(bank.x*.58,2.))+1.1*gardenNoise(vec2(bank.x*1.19,1.));
        reflection=mix(reflection,reflected, (.78-.19*gardenNoise(bank*5.))*(1.-smoothstep(leafline-.25,leafline+.14,bank.y)));
        if(ray.x>.018) {
          vec3 wall=spot+ray*((6.25-spot.x)/ray.x);
          float wing=abs(wall.z+12.35), roof=4.65-.70*wing+.19*pow(min(wing,2.6)/2.6,4.);
          float edge=(1.-smoothstep(2.53,2.69,wing))*step(roof-.57,wall.y)*(1.-smoothstep(roof,roof+.055,wall.y));
          float pillars=step(1.34,wing)*(1.-step(1.52,wing))*step(.40,wall.y)*(1.-step(2.92,wall.y));
          reflection=mix(reflection,reflected*.58,clamp(edge+pillars,0.,1.)*.83);
        }
        float fresnel=.26+.66*pow(1.-max(view.y,0.),1.4);
        vec3 c=mix(sage*(.86+.12*gardenNoise(q*1.8)+.10*d),reflection,fresnel);
        float pencil=sin(q.y*42.+3.*sin(q.x*2.1+q.y*2.)+time*.98);
        float glints=smoothstep(.962,1.,pencil)*smoothstep(.58,.87,gardenNoise(q*vec2(1.1,10.)+time*.038));
        c=mix(c,foam,.38*glints);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  surface.mesh(scene,'一池碧水',material,false,false);
}

export function buildLandscape(scene,time) {
  skyAndHills(scene);
  addEarth(scene);
  const paving=new GardenBatch(),rand=randomSource(7330);
  pave(paving,mainSamples.filter(([,z]) => z <= 5.2),.84,rand);
  for (const samples of spurSamples) pave(paving,samples,.54,rand);
  paving.mesh(scene,'苔缝青石路',grainMaterial('flagstones'),false,true);
  addPond(scene,time);
}
