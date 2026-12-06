import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { GardenBatch, TAU, clamp, grainMaterial, ink, mixInk, randomSource } from './garden-geometry.js';
import { bridge, clearPath, pondEdge, terrain } from './garden-land.js';

// 太湖石逐点雕出瘦、皱、漏、透的石形。孔洞前后相通，可以透见后面的竹叶。
function taihu(batch,x,z,width,height,depth,turn,seed) {
  const rand=randomSource(seed), n=24;
  const dummy=grainMaterial('rock');
  const field=new MarchingCubes(n,dummy,false,false,4500);
  field.isolation=0;
  const lobes=[
    [-.04,-.70,.02,.65,.23,.47],[-.15,-.38,.01,.43,.51,.42],
    [.13,-.07,.015,.51,.39,.39],[-.22,.20,.04,.27,.54,.36],
    [.23,.37,-.09,.47,.26,.35],[-.10,.63,-.02,.34,.25,.32],[.14,.77,-.1,.22,.12,.19],
  ].map(([a,b,c,w,h,d])=>[a+(rand()-.5)*.13,b,c+(rand()-.5)*.10,w,h,d]);
  for(let k=0;k<n;k++)for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const xx=2*i/n-1,yy=2*j/n-1,zz=2*k/n-1;
    let sdf=2;
    for(const [a,b,c,w,h,d] of lobes) {
      const e=(Math.hypot((xx-a)/w,(yy-b)/h,(zz-c)/d)-1)*Math.min(w,h,d);
      const blend=Math.max(.115-Math.abs(sdf-e),0)/.115;
      sdf=Math.min(sdf,e)-blend*blend*.02875;
    }
    const hollow=(cx,cy,rx,ry,tilt)=>(Math.hypot((xx-cx-zz*tilt)/rx,(yy-cy+zz*.16)/ry)-1)*Math.min(rx,ry);
    sdf=Math.max(sdf,-hollow(-.073,-.255,.181,.128,.21),-hollow(.051,.221,.214,.114,-.29),
      -hollow(-.204,.531,.085,.100,.19));
    sdf+=.034*Math.sin(14*xx+3*yy+8*zz)*Math.sin(9*yy-4*zz)
      +.014*Math.sin(26*yy+10*xx+15*zz);
    field.field[i+j*n+k*n*n]=-sdf;
  }
  field.update();
  const cs=Math.cos(turn),sn=Math.sin(turn),base=terrain(x,z)-.03;
  for(let i=0;i<field.count;i+=3) {
    const pts=[],shades=[];
    for(let j=0;j<3;j++) {
      const k=(i+j)*3,a=field.positionArray[k],b=field.positionArray[k+1],c=field.positionArray[k+2];
      const xx=a*width,zz=c*depth;
      pts.push([x+xx*cs-zz*sn,base+(b+.86)*height,z+xx*sn+zz*cs]);
      const normalY=field.normalArray[k+1];
      const grain=Math.sin(a*27+b*12+c*18)*.06+Math.sin(13*b+4*a)*.065;
      const limestone=mixInk('#68726e','#aab1a1',clamp(.37+.22*normalY+grain+b*.12,0,1));
      shades.push(mixInk(limestone,'#788b60',clamp(normalY*1.05-.36+grain,0,.44)));
    }
    batch.tri(...pts,...shades);
  }
  field.geometry.dispose();
  dummy.dispose();
}

function cobble(batch,x,y,z,w,h,d,angle,rand,moss=false) {
  const n=8,rows=5,cs=Math.cos(angle),sn=Math.sin(angle);
  const contour=Array.from({length:n},()=>.81+rand()*.29);
  const color=ink(rand()>.45?'#828e84':'#91998b',.82+rand()*.23);
  const top=mixInk(color,'#819161',moss?.60:.27);
  batch.surface(n,rows,(u,v)=>{
    const k=Math.round(u*n)%n,a=u*TAU,phi=v*Math.PI/2;
    const taper=.10+.90*Math.cos(phi);
    const dx=Math.cos(a)*contour[k]*taper*w, dz=Math.sin(a)*contour[k]*taper*d;
    return [x+dx*cs-dz*sn+v*.08*w, y+h*Math.sin(phi)+(contour[k]-.96)*h*.22*(1-v),z+dx*sn+dz*cs];
  },(u,v)=>mixInk(color,top,clamp(v*1.5-.47+.14*Math.sin(TAU*u*2),0,1)));
}

export function addStones(scene,obstacles,hits) {
  const rock=new GardenBatch(),scholars=new GardenBatch(),rand=randomSource(72542);
  for(const [x,z,w,h,d,a,seed] of [
    [-3.38,-9.24,1.28,1.52,1.40,-.37,2431],[-4.30,-9.78,1.05,.86,1.27,.53,185],
    [2.82,-6.76,.78,1.00,.96,.28,385],[5.09,-16.45,.93,1.13,1.07,-.2,213],
    [-4.02,-.35,1.03,.87,1.16,.65,124],
  ]) {
    taihu(scholars,x,z,w,h,d,a,seed);
    hits.push([x,z,w*.52]);
    for(let k=0;k<9;k++){
      const angle=rand()*TAU,r=.30+rand()*.82,xx=x+Math.cos(angle)*r,zz=z+Math.sin(angle)*r;
      cobble(rock,xx,terrain(xx,zz)-.071,zz,.24+rand()*.42,.11+rand()*.22,.25+rand()*.24,rand()*6,rand,rand()>.5);
    }
  }
  for(let i=0;i<105;i++){
    const angle=i*TAU/105+(rand()-.5)*.034,[x,z]=pondEdge(angle,.965+rand()*.11);
    if(Math.abs(z-bridge.z)<.87 || Math.sin(angle*3+.5)>.56 && rand()>.25) continue;
    cobble(rock,x,terrain(x,z)-.08,z,.23+rand()*.36,.12+rand()*.28,.17+rand()*.28,angle+1.6,rand,rand()>.45);
  }
  for(const [cx,cz,rx,rz,n] of [[-6,6,3,2.6,20],[8,5,3.4,2.6,17],[-8.1,-13,1.7,2.4,14],[2.8,-17.4,1.7,1.0,10],[-12,13,3,1.7,16]]) {
    for(let j=0;j<n;j++) {
      const x=cx+(rand()-.5)*rx,z=cz+(rand()-.5)*rz;
      if(clearPath(x,z)<.24)continue;
      const s=.32+rand()**2*.84;
      cobble(rock,x,terrain(x,z)-.06,z,s*(.75+rand()*.47),s*(.39+rand()*.42),s*.79,rand()*6.28,rand,true);
      if(s>.67)hits.push([x,z,s*.67]);
    }
  }
  const material=grainMaterial('limestone');
  obstacles.push(scholars.mesh(scene,'瘦漏太湖石',material));
  rock.mesh(scene,'沿岸叠石',material);
}
