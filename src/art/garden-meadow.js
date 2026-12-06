import * as T from 'three';
import { GardenBatch, TAU, clamp, ink, lerp, matte, mixInk, randomSource, smooth } from './garden-geometry.js';
import { bridge, clearPath, cloister, mainPathX, pavilion, pond, pondDistance, pondEdge, terrain } from './garden-land.js';

export function lance(batch,a,b,width,angle,color,light=1.1) {
  const x=Math.cos(angle)*width, z=Math.sin(angle)*width;
  const mid=[lerp(a[0],b[0],.48),lerp(a[1],b[1],.48)+width*.18,lerp(a[2],b[2],.48)];
  const center=[mid[0],mid[1]+width*.39,mid[2]];
  const left=[mid[0]-x,mid[1],mid[2]-z],right=[mid[0]+x,mid[1],mid[2]+z];
  const base=batch.point(a,ink(color,.77)),l=batch.point(left,color),r=batch.point(right,ink(color,.91));
  const tip=batch.point(b,ink(color,light)),rib=batch.point(center,ink(color,1.10));
  batch.indices.push(base,l,rib,l,tip,rib,rib,tip,r,r,base,rib);
}

export function instanced(scene,name,geometry,material,items,shadow=false) {
  if(!items.length) return;
  const mesh=new T.InstancedMesh(geometry,material,items.length);
  const matrix=new T.Matrix4(),q=new T.Quaternion(),pos=new T.Vector3(),sc=new T.Vector3(),up=new T.Vector3(0,1,0),col=new T.Color();
  items.forEach(([x,y,z,turn,sx,sy,sz,c],i)=>{
    pos.set(x,y,z);q.setFromAxisAngle(up,turn);sc.set(sx,sy,sz);matrix.compose(pos,q,sc);
    mesh.setMatrixAt(i,matrix);col.fromArray(ink(c));mesh.setColorAt(i,col);
  });
  mesh.computeBoundingSphere();
  mesh.name=name;mesh.castShadow=shadow;mesh.receiveShadow=true;scene.add(mesh);
  return mesh;
}

function blowing(time) {
  const m=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  m.customProgramCacheKey=()=> 'garden-wind-v3';
  m.onBeforeCompile=s=>{
    s.uniforms.gardenWind=time;
    s.fragmentShader=s.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal *= faceDirection;');
    s.vertexShader='uniform float gardenWind;\n'+s.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vec2 anchor=instanceMatrix[3].xz;
      float gust=sin(anchor.x*.59+anchor.y*.84+gardenWind*1.32)+.47*sin(anchor.x*1.4-anchor.y*.52+gardenWind*1.8);
      vec2 flow=vec2(.88,.40)*gust*min(position.y*position.y,.38)*.58;
      transformed.x+=dot(flow,normalize(instanceMatrix[0].xz));
      transformed.z+=dot(flow,normalize(instanceMatrix[2].xz));
    `);
  };
  return m;
}

function grassClump(rand,sedge) {
  const batch=new GardenBatch(),count=sedge?7:6;
  for(let j=0;j<count;j++){
    const a=rand()*TAU,r=rand()*.132,h=(sedge?.33:.27)*(.54+rand()*.94);
    const x=Math.cos(a)*r,z=Math.sin(a)*r,bend=(.32+rand()*.69)*h,wide=.006+rand()*(sedge?.010:.014);
    const windAngle=a+(rand()-.5)*.79,dx=Math.cos(windAngle),dz=Math.sin(windAngle);
    const c=ink('#ffffff',.82+rand()*.24);
    const centers=[[x,0,z],[x+dx*bend*.16,h*.57,z+dz*bend*.16],
      [x+dx*bend*.54,h*.88,z+dz*bend*.54],[x+dx*bend,h*(.89+rand()*.12),z+dz*bend]];
    const s=batch.positions.length/3;
    for(let k=0;k<3;k++) {
      const w=wide*[.74,1,.49][k],p=centers[k],paint=ink(c,[.42,.91,1.10][k]);
      batch.point([p[0]+dz*w,p[1],p[2]-dx*w],paint);
      batch.point([p[0]-dz*w,p[1],p[2]+dx*w],ink(paint,.93));
    }
    batch.point(centers[3],ink(c,1.16));
    batch.indices.push(s,s+1,s+3,s,s+3,s+2,s+2,s+3,s+5,s+2,s+5,s+4,s+4,s+5,s+6);
  }
  const geo=batch.geometry(),normals=geo.attributes.normal;
  // 草叶半透，法线稍朝向天光，避免薄叶的背面形成整片黑影。
  for(let i=0;i<normals.count;i++){
    const n=new T.Vector3(normals.getX(i)*.42,.84,normals.getZ(i)*.42).normalize();
    normals.setXYZ(i,n.x,n.y,n.z);
  }
  return geo;
}

function blossom(batch,x,y,z,size,petals,color,center,tilt,rand) {
  const cy=y+.008,s=rand()*TAU;
  for(let i=0;i<petals;i++) {
    const a=s+i*TAU/petals,c=Math.cos(a),d=Math.sin(a),r=size*(.88+rand()*.2);
    const mid=[x+c*r*.53,cy+tilt*.47,z+d*r*.53];
    const tip=[x+c*r,cy+tilt+rand()*.009,z+d*r];
    const w=size*(petals>6?.22:.35);
    batch.quad([x,cy,z],[mid[0]-d*w,mid[1],mid[2]+c*w],tip,[mid[0]+d*w,mid[1],mid[2]-c*w],
      ink(color,.76),color,ink(color,1.10),color);
  }
  const crown=[x,cy+size*.16,z];
  for(let i=0;i<5;i++) {
    const a=i/5*TAU,b=(i+1)/5*TAU;
    batch.tri(crown,[x+Math.cos(b)*size*.21,cy,z+Math.sin(b)*size*.21],
      [x+Math.cos(a)*size*.21,cy,z+Math.sin(a)*size*.21],center);
  }
}

function wildFlower(species,rand) {
  const batch=new GardenBatch(),stem='#708151',leaf='#83935b';
  if(species===3) {
    const tip=[.056,.58,-.046];
    batch.tube([[0,0,0],[.013,.29,.001],tip],[.009,.006,.004],stem,3);
    for(let k=0;k<14;k++){
      const t=k/15,h=.40+t*.15,a=k*2.4;
      const x=.026+.031*t,z=-.025-.018*t;
      lance(batch,[x,h,z],[x+.043*Math.cos(a),h+.034,z+.043*Math.sin(a)],.010,a+1.57,'#c2b47e');
    }
  } else if(species===1) {
    batch.tube([[0,0,0],[-.013,.24,0],[.025,.53,-.025]],[.010,.007,.003],stem,3);
    for(let k=0;k<10;k++) {
      const t=k/10,a=k*2.42,h=.29+t*.24,r=.029*(1-t*.75);
      blossom(batch,.026*t+Math.cos(a)*r,h,-.025*t+Math.sin(a)*r,.029*(1-.45*t),4,
        k<5?'#9496b2':'#b8b3c7','#d0bc93',.011,rand);
    }
  } else {
    const cream=species===0,heads=cream?3:2;
    batch.tube([[0,0,0],[-.018,.22,.01],[.037,.39,-.012]],[.009,.006,.004],stem,3);
    for(let k=0;k<heads;k++) {
      const a=k*2.5+.30,x=.036+Math.cos(a)*(.047+k*.016),z=Math.sin(a)*(.058+k*.012),h=.36+k*.036;
      batch.rod([-.005,.25,.008],[x,h,z],.0038,stem,3);
      blossom(batch,x,h,z,cream?.049:.045,cream?7:5,cream?'#efead7':'#d9b96c',
        '#b79551',cream?.004:.017,rand);
    }
  }
  for(let k=0;k<4;k++) {
    const h=.042+k*.045,a=k*2.14+.66;
    lance(batch,[0,h,0],[Math.cos(a)*.092,h+.067,Math.sin(a)*.092],.019,a+1.57,leaf);
  }
  return batch.geometry();
}

function beds(x,z) {
  if(z<-1.1) {
    if(Math.abs(z+2)<.46 || Math.abs(z+19)<.42 || pondDistance(x,z)<1.03) return false;
    if(Math.abs(x-pavilion.x)<2.19 && Math.abs(z-pavilion.z)<2.04) return false;
  }
  return clearPath(x,z)>-.018;
}

function grassAndFlowers(scene,time,rand) {
  const m=blowing(time),grass=[[],[]];
  for(let i=0;i<9150;i++){
    const exterior=i<6730, x=(rand()-.5)*(exterior?32:20.9),z=exterior?lerp(-1.62,20.5,rand()):lerp(-18.4,-2.54,rand());
    if(!beds(x,z)) continue;
    const y=terrain(x,z)-.013, edge=clearPath(x,z),type=rand()<.28?1:0;
    let s=(exterior?.85:.59)*(.66+rand()*.79);
    const p=.53+.23*Math.sin(z*.79+x*.53)+.11*Math.sin(x*1.7-z*.55)+.13*(rand()-.5);
    const c=mixInk(exterior?'#488052':'#407256',type?'#9db773':'#8daa65',clamp(p+.13*type,0,1));
    if(edge<.22)s*=.62;
    // 人卧过的这小片草稍微压低，周围仍被细草与花丛包围。
    if(exterior) s*=.30+.70*smooth(.38,1.22,Math.hypot(x,(z-14.2)*.77));
    grass[type].push([x,y,z,rand()*TAU,s*(.8+rand()*.43),s*(.79+rand()*.54),s,c]);
  }
  grass.forEach((items,type)=>instanced(scene,type?'细叶芒丛':'随风草甸',grassClump(rand,!!type),m,items));
  const flowers=[[],[],[],[]];
  const groups=[
    [-1.57,14.46,.99,1.20,0,48],[1.72,14.88,1.18,1.4,1,44],
    [-2.20,10.0,1.45,1.5,0,105],[2.51,9.4,1.7,2.2,0,126],[-3.36,7.25,1.9,1.8,1,130],
    [-1.91,4.83,1.21,1.45,0,115],[2.75,5.70,1.25,2.3,2,118],[5.25,7.3,2.2,2.1,3,100],
    [-5.5,11.5,2.2,1.7,2,95],[4.3,12.4,2.1,1.7,1,95],[-5.6,3.0,1.9,1.9,2,99],
    [2.28,1.9,1.3,1.5,0,85],[-1.92,.55,1.5,1.25,1,74],[7.65,2.9,1.95,1.6,0,80],
    [-8.1,6.0,2.3,2.1,3,95],[11.6,11.7,3.8,3.1,3,115],[-9.7,15,3,2,0,100],
    [-2.44,-4.2,.84,.74,0,40],[1.18,-4.7,.64,.90,1,34],[-2.94,-8.1,1.09,1.12,0,46],
    [-2.45,-11.7,1.10,1.25,2,47],[2.37,-15.65,1.09,.8,0,42],[7.24,-16.65,1.1,.73,1,44],
  ];
  for(const [cx,cz,rx,rz,kind,count] of groups) {
    for(let k=0;k<count;k++){
      const a=rand()*TAU,r=Math.sqrt(rand())*(.76+.26*Math.sin(3*a+.7));
      const x=cx+Math.cos(a)*r*rx,z=cz+Math.sin(a)*r*rz;
      if(!beds(x,z))continue;
      const type=rand()>.91?(kind+1)%4:kind,s=(z<-2?.70:.87)*(.64+rand()*.62);
      const pale=mixInk('#d5d9c9','#ffffff',.49+.49*rand());
      flowers[type].push([x,terrain(x,z)-.002,z,rand()*TAU,s,s*(.85+rand()*.34),s,pale]);
    }
  }
  const labels=['白色野菊','淡紫花穗','黄花草丛','金色芒穗'];
  flowers.forEach((items,k)=>instanced(scene,labels[k],wildFlower(k,rand),m,items));
}

function lotusLeaf(batch,x,y,z,rad,turn,tilt,rand) {
  const n=19,paint=mixInk('#567e68','#86a077',rand()),mid=[x,y+.013,z];
  const rings=[[],[]];
  for(let i=0;i<=n;i++) {
    const a=turn+.10+i*(TAU-.24)/n;
    const edge=rad*(.93+.077*Math.sin(4*a+.6)+.046*Math.sin(7*a));
    for(let ring=0;ring<2;ring++){
      const r=edge*(ring?.99:.58);
      rings[ring].push([x+Math.cos(a)*r,y+tilt*Math.cos(a-turn+.74)*r
        +.12*r+.059*rad*Math.sin(6*a)*ring,z+Math.sin(a)*r]);
    }
  }
  for(let i=0;i<n;i++){
    const color=ink(paint,1+.075*Math.sin(i*.33));
    batch.tri(mid,rings[0][i+1],rings[0][i],ink(color,.84),color,color);
    batch.quad(rings[0][i],rings[0][i+1],rings[1][i+1],rings[1][i],color,color,
      ink(color,1.14),ink(color,1.10));
    if(i%2===0)batch.tube([mid,rings[0][i],rings[1][i]],[.0028,.002,.0008],ink(paint,1.25),3);
  }
}

function lotusFlower(batch,x,y,z,s,rand) {
  for(let tier=0;tier<3;tier++){
    const count=[10,8,6][tier],reach=[.126,.097,.055][tier]*s,h=[.083,.112,.13][tier]*s;
    for(let i=0;i<count;i++){
      const a=TAU*(i/count+tier*.078),c=Math.cos(a),d=Math.sin(a),w=reach*.33;
      const mid=[x+c*reach*.59,y+h*.57,z+d*reach*.59],tip=[x+c*reach,y+h,z+d*reach];
      const l=[mid[0]-d*w,mid[1]+.009,mid[2]+c*w],r=[mid[0]+d*w,mid[1]+.009,mid[2]-c*w];
      const base=[x+c*.014,y,z+d*.014],ridge=[mid[0],mid[1]-.012,mid[2]];
      const petal=mixInk('#f2ded0','#e9cad0',rand());
      batch.tri(base,l,ridge,'#d4bbaf',petal,petal);batch.tri(ridge,l,tip,petal,petal,'#d69fa9');
      batch.tri(base,ridge,r,'#dbc3b6',petal,petal);batch.tri(ridge,tip,r,petal,'#d59fa8',petal);
    }
  }
  batch.tube([[x,y+.055*s,z],[x,y+.108*s,z]], [.019*s,.028*s],'#c9b267',8);
}

function pondPlants(scene,rand) {
  const pads=new GardenBatch(),rush=new GardenBatch();
  for(const [cx,cz,count] of [[2.84,-8.13,18],[4.45,-7.05,16],[5.10,-9.0,15],[3.65,-10.6,13],
      [4.58,-13.18,8],[2.55,-11.05,11],[6.03,-9.70,10]]){
    for(let i=0;i<count;i++){
      const a=rand()*TAU,r=Math.sqrt(rand())*.84,x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r;
      if(pondDistance(x,z)>.936 || Math.abs(z-bridge.z)<.78)continue;
      const high=rand()<.24,y=pond.level+.013+rand()*(high?.25:.049),rad=.097+rand()*.173;
      lotusLeaf(pads,x,y,z,rad,rand()*TAU,high?rand()*.53:.025+rand()*.09,rand);
      if(high)pads.rod([x+.021,pond.level-.02,z+.013],[x,y+.01,z],.006,'#78895f',5);
      if(i%7===0){
        const xx=x+.061,zz=z+.038,yy=pond.level+.20+.18*rand();
        pads.tube([[x,pond.level-.03,z],[x+.018,yy*.53,z+.012],[xx,yy,zz]],[.006,.006,.004],'#768a61',5);
        lotusFlower(pads,xx,yy,zz,.72+rand()*.35,rand);
      }
    }
  }
  for(let k=0;k<88;k++){
    const a=TAU*(k+rand())/88,[x,z]=pondEdge(a,.997+rand()*.099);
    if(Math.abs(z-bridge.z)<1.03 || Math.abs(x-pavilion.x)<1.95 && Math.abs(z-pavilion.z)<2.08 || Math.sin(a*4+.9)>.65) continue;
    const y=Math.max(pond.level-.04,terrain(x,z)),tall=rand()>.55;
    for(let i=0;i<9;i++){
      const f=rand()*TAU,r=.054+.13*rand(),h=(tall?.60:.37)*(.62+rand()*.70),dx=Math.cos(f),dz=Math.sin(f);
      const base=[x+dx*r,y,z+dz*r];
      lance(rush,base,[x+dx*(r+h*.37),y+h,z+dz*(r+h*.37)],.020+rand()*.018,f+1.57,
        mixInk('#617f60','#8b9e72',rand()));
      if(i===0 && tall) {
        const end=[base[0]+dx*.12,y+h*1.10,base[2]+dz*.12];
        rush.rod(base,end,.007,'#718966',5);
        if(k%3===0)blossom(rush,end[0],end[1],end[2],.067,5,'#a7a2bd','#bdac78',.026,rand);
        else rush.tube([end,[end[0]+.014,end[1]+.088,end[2]+.02]],[.016,.010],'#867452',6);
      }
    }
  }
  pads.mesh(scene,'莲叶与荷花',matte(),false,true);
  rush.mesh(scene,'菖蒲和岸芷',matte(),false,true);
}

export function addMeadow(scene,time) {
  const rand=randomSource(516320);
  grassAndFlowers(scene,time,rand);
  pondPlants(scene,rand);
}
