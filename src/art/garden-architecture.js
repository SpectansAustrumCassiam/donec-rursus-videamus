import { BACK, EAST, FRONT, WEST, bridge, bridgeHeight, cloister, pavilion } from './garden-land.js';
import { GardenBatch, TAU, clamp, grainMaterial, ink, lerp, matte, mixInk, randomSource } from './garden-geometry.js';

const chalk='#e6e6d6', gravel='#92968b', brick='#89948c', cap='#59615e';
const wood='#654735', dark='#493c32', warm='#795641', clay='#4f5959', shadow='#364340';
let rand;

function frame(a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz), x=dx/length,z=dz/length;
  return {length, at:(u,y,v=0)=>[a[0]+x*u-z*v,y,a[1]+z*u+x*v]};
}

function prism(batch,f,s,e,base,top,thickness,color) {
  const p=f.at,h0=typeof top==='function' ? top(s):top,h1=typeof top==='function'?top(e):top;
  const t=thickness/2;
  batch.quad(p(s,base,t),p(e,base,t),p(e,h1,t),p(s,h0,t),color);
  batch.quad(p(e,base,-t),p(s,base,-t),p(s,h0,-t),p(e,h1,-t),color);
  batch.quad(p(s,h0,t),p(e,h1,t),p(e,h1,-t),p(s,h0,-t),color);
  batch.quad(p(s,base,-t),p(s,base,t),p(s,h0,t),p(s,h0,-t),color);
  batch.quad(p(e,base,t),p(e,base,-t),p(e,h1,-t),p(e,h1,t),color);
}

function cappedWall(cover,detail,f,height) {
  const n=Math.ceil(f.length/.19), p=f.at;
  for (let k=0;k<n;k++) {
    const a=f.length*k/n,b=f.length*(k+1)/n,ha=height(a),hb=height(b);
    const tone=ink(clay,.86+.20*rand());
    for (const sign of [-1,1]) {
      cover.quad(p(a,ha+.10,sign*.27),p(b,hb+.10,sign*.27),
        p(b,hb+.25,0),p(a,ha+.25,0),tone);
      cover.quad(p(a,ha+.055,sign*.29),p(b,hb+.055,sign*.29),
        p(b,hb+.10,sign*.27),p(a,ha+.10,sign*.27),ink(cap,.88));
      detail.tube([p(a,ha+.263,0),p(a,ha+.22,sign*.12),p(a,ha+.122,sign*.30)],
        [.032,.035,.039],ink('#68706a',.86+.15*rand()),6);
      detail.rod(p(a,ha+.056,sign*.235),p(b,hb+.056,sign*.235),.032,shadow,5);
    }
    detail.rod(p(a,ha+.271,0),p(b,hb+.271,0),.052,ink('#687168',.86+.14*rand()),8);
  }
}

function screen(detail,f,start,end,y0,y1) {
  const p=f.at,mid=(y0+y1)/2;
  for(const u of [start,end]) detail.beam(p(u,y0),p(u,y1),.18,.085,brick);
  for(const y of [y0,y1]) detail.beam(p(start-.05,y),p(end+.05,y),.20,.09,brick);
  const left=start+.08,right=end-.08,low=y0+.062,high=y1-.062;
  const link=(u1,h1,u2,h2,w=.039)=>detail.beam(p(u1,h1),p(u2,h2),.080,w,dark);
  link(left,low,right,low,.052);link(left,high,right,high,.052);
  link(left,low,left,high,.052);link(right,low,right,high,.052);
  const count=Math.max(2,Math.round((right-left)/.39));
  for(let i=0;i<count;i++){
    const a=lerp(left,right,i/count),b=lerp(left,right,(i+1)/count),m=(a+b)/2;
    link(a,mid,m,high);link(m,high,b,mid);link(b,mid,m,low);link(m,low,a,mid);
    if(i%2===0) {
      link(m,mid+.128,m+.071,mid);link(m+.071,mid,m,mid-.128);
      link(m,mid-.128,m-.071,mid);link(m-.071,mid,m,mid+.128);
    }
  }
}

function gardenWall(g,a,b,h,windows=[]) {
  const f=frame(a,b),height=typeof h==='number'?()=>h:h;
  const sorted=windows.slice().sort((s,e)=>s[0]-e[0]);
  const body=(start,end,lower,top)=>{
    const length=end-start,steps=Math.max(1,Math.ceil(length/.55));
    for(let i=0;i<steps;i++) prism(g.wall,f,start+length*i/steps,start+length*(i+1)/steps,lower,top,.31,chalk);
  };
  let prev=0;
  for(const [left,right] of sorted){
    body(prev,left,-.06,height);
    body(left,right,-.06,.88);
    body(left,right,1.69,height);
    screen(g.joinery,f,left,right,.88,1.69);
    prev=right;
  }
  body(prev,f.length,-.06,height);
  cappedWall(g.roof,g.tiles,f,height);
  // 青砖墙裙分两皮错缝出挑，近水位置的灰浆颜色略深。
  for(let row=0;row<2;row++){
    let u=0;
    while(u<f.length-.005){
      const length= u===0 && row? .26:.43+rand()*.28;
      const end=Math.min(f.length,u+length);
      g.stone.beam(f.at(u,.07+row*.105),f.at(end-.007,.07+row*.105),.347,.098,
        ink(row?brick:'#79867d',.83+.19*rand()));
      u=end;
    }
  }
}

function moonGate(g) {
  const f=frame([-2.02,FRONT],[2.02,FRONT]),cy=1.30,r=1.49,w=2.02;
  const top=x=>3.13+.055*Math.cos((x-w)*1.55);
  const world=(x,y,z)=>[x,y,FRONT+z];
  function panel(x0,x1,lo0,lo1,hi0,hi1) {
    for (const z of [.185,-.185]) {
      g.wall.quad(world(x0,lo0,z),world(x1,lo1,z),world(x1,hi1,z),world(x0,hi0,z),chalk);
    }
    g.wall.quad(world(x0,lo0,-.185),world(x1,lo1,-.185),world(x1,lo1,.185),world(x0,lo0,.185),chalk);
    g.wall.quad(world(x0,hi0,.185),world(x1,hi1,.185),world(x1,hi1,-.185),world(x0,hi0,-.185),chalk);
  }
  panel(-w,-r,-.06,-.06,top(0),top(w-r));
  panel(r,w,-.06,-.06,top(w+r),top(2*w));
  for (let j=0;j<60;j++) {
    const a=j*Math.PI/60,b=(j+1)*Math.PI/60;
    const x0=-r*Math.cos(a),x1=-r*Math.cos(b),y0=r*Math.sin(a),y1=r*Math.sin(b);
    panel(x0,x1,cy+y0,cy+y1,top(x0+w),top(x1+w));
    if(cy-y0>-.06 || cy-y1>-.06) panel(x0,x1,-.07,-.07,Math.max(-.07,cy-y0),Math.max(-.07,cy-y1));
  }
  cappedWall(g.roof,g.tiles,f,top);
  const circle=(a,r,z)=>world(r*Math.cos(a),cy+r*Math.sin(a),z);
  const start=Math.asin((.055-cy)/r),end=Math.PI-start,n=58;
  for(let k=0;k<n;k++){
    const a=lerp(start,end,k/n),b=lerp(start,end,(k+1)/n), seam=.0016;
    const stone=ink('#abb3a9',.9+rand()*.13);
    g.stone.quad(circle(a,r-.013,-.21),circle(b,r-.013,-.21),circle(b,r-.013,.21),circle(a,r-.013,.21),stone);
    for(const sign of [-1,1]){
      const inner=r-.012,outer=r+.138;
      g.stone.quad(circle(a,inner,sign*.215),circle(b-seam,inner,sign*.215),
        circle(b-seam,outer,sign*.215),circle(a,outer,sign*.215),stone);
      g.stone.quad(circle(a,r+.153,sign*.20),circle(b,r+.153,sign*.20),
        circle(b,r+.176,sign*.196),circle(a,r+.176,sign*.196),ink('#909b91',.96));
      g.stone.quad(circle(a,inner,sign*.219),circle(b,inner,sign*.219),
        circle(b,inner+.026,sign*.23),circle(a,inner+.026,sign*.23),'#bcc2b5');
    }
  }
  // 门洞下沿沉入路面，入园时石圈从行人两侧自然升起。
  g.stone.box(0,.151,FRONT,1.51,.085,.52,'#a4aea1');
}

function brackets(g,p,height,axisX,axisZ) {
  // 梁头、栱臂、斗口按三层出跳，轮廓在天光下清楚可见。
  const base=[p[0],height,p[2]];
  g.joinery.box(base[0],height-.11,base[2],.23,.12,.23,wood);
  for(const sign of [-1,1]) {
    const end=[base[0]+axisX*sign*.40,height+.081,base[2]+axisZ*sign*.40];
    g.joinery.beam([base[0]+axisX*sign*.05,height-.28,base[2]+axisZ*sign*.05],end,.094,.10,wood);
    g.joinery.box(end[0],height+.095,end[2],.125,.085,.125,warm);
  }
}

function pavilionRoof(g) {
  const {x,z}=pavilion,half=2.46,peak=4.91,eave=2.84;
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
  const point=(face,u,r)=>{
    const a=corners[face],b=corners[(face+1)%4],corner=Math.abs(u*2-1);
    const spread=r*(half+.13*corner**4*r*r);
    return [x+lerp(a[0],b[0],u)*spread,
      eave+(peak-eave)*Math.max(0,1-r)**1.72+.55*corner**3.7*r**2.55,z+lerp(a[1],b[1],u)*spread];
  };
  for(let face=0;face<4;face++) {
    const color=(u,v)=>ink(clay,.83+.082*Math.sin(32*u+12*v)+.082*(1-v));
    g.roof.surface(34,21,(u,v)=>point(face,u,lerp(.025,1,v)),color);
    for(let k=0;k<=25;k++){
      const u=k/25;
      const pts=Array.from({length:14},(_,j)=>{
        const p=point(face,u,lerp(.08,1.006,j/13));
        p[1]+=.020;
        return p;
      });
      const barrel=ink(k%4===0?'#69736d':'#606a67',.80+.18*rand());
      g.tiles.tube(pts,pts.map((_,i)=>lerp(.013,.043,i/13)),barrel,6);
      const last=pts.at(-1),beyond=point(face,u,1.017);
      beyond[1]=last[1]-.010;
      g.tiles.tube([last,beyond],[.044,.047],ink('#71796f',.88+.12*rand()),8);
      if(k%2===0) {
        const rafter=Array.from({length:7},(_,j)=>{
          const p=point(face,u,lerp(.50,1,j/6));p[1]-=.102;return p;
        });
        g.joinery.tube(rafter,.040,ink(warm,.76+.19*rand()),6);
      }
    }
    // 各坡瓦楞沿排水方向汇向攒尖；檐口在四角逐段抬高。
    const hip=Array.from({length:16},(_,j)=>{const p=point(face,0,j/15);p[1]+=.084;return p;});
    g.tiles.tube(hip,hip.map((_,j)=>lerp(.087,.074,j/15)),'#68716a',8);
    const tail=hip.at(-1),c=corners[face];
    g.tiles.tube([tail,[tail[0]+.105*c[0],tail[1]+.13,tail[2]+.105*c[1]],
      [tail[0]+.14*c[0],tail[1]+.265,tail[2]+.14*c[1]]],[.08,.055,.006],cap,8);
    const lip=Array.from({length:37},(_,i)=>point(face,i/36,1.005));
    g.tiles.tube(lip,.046,shadow,6);
    g.joinery.tube(lip.map(p=>[p[0],p[1]-.074,p[2]]),.059,wood,6);
  }
  g.tiles.tube([[x,4.91,z],[x,5.015,z],[x,5.088,z],[x,5.19,z],[x,5.30,z]],
    [.18,.125,.15,.085,.017],'#606c62',12);
}

function addPavilion(g,hits) {
  const {x,z,floor}=pavilion;
  g.stone.box(x,.225,z,3.64,.315,3.64,'#929a8b');
  g.stone.box(x,.365,z,3.74,.105,3.74,'#b5b9a6');
  for(let i=0;i<6;i++) for(let j=0;j<6;j++){
    g.stone.box(x+(i-2.5)*.60,.416,z+(j-2.5)*.60,.589,.030,.589,ink('#a1a897',.91+rand()*.105));
  }
  for(const s of [-1,1]){
    g.stone.box(x+s*1.93,.221,z,.31,.13,2.12,'#a0a795');
    g.stone.box(x+s*2.09,.16,z,.19,.095,1.96,'#a7ad9a');
  }
  const spans=[
    [[x-1.47,z-1.47],[x+1.47,z-1.47]],
    [[x+1.47,z-1.47],[x+1.47,z+1.47]],
    [[x+1.47,z+1.47],[x-1.47,z+1.47]],
    [[x-1.47,z+1.47],[x-1.47,z-1.47]],
  ];
  for(const [a,b] of spans) {
    g.stone.tube([[a[0],floor,a[1]],[a[0],floor+.08,a[1]],[a[0],floor+.14,a[1]],
      [a[0],floor+.22,a[1]]],[.19,.19,.16,.135],gravel,12);
    g.joinery.tube([[a[0],floor+.19,a[1]],[a[0],1.78,a[1]],[a[0],2.90,a[1]]],
      [.116,.105,.10],ink(wood,.98+rand()*.09),12);
    hits.push([a[0],a[1],.14]);
    const f=frame(a,b),p=f.at,L=f.length;
    g.joinery.beam(p(-.19,2.81),p(L+.19,2.81),.17,.19,wood);
    for(const h of [2.33,2.65]) g.joinery.beam(p(.07,h),p(L-.07,h),.115,.067,dark);
    const count=7;
    for(let j=0;j<count;j++) {
      const l=lerp(.07,L-.07,j/count),r=lerp(.07,L-.07,(j+1)/count),m=(l+r)*.5;
      g.joinery.beam(p(l,2.34),p(l,2.64),.053,.039,warm);
      g.joinery.beam(p(l+.034,2.43),p(m,2.43),.05,.036,wood);
      g.joinery.beam(p(m,2.43),p(m,2.56),.05,.036,wood);
      g.joinery.beam(p(m,2.56),p(r-.034,2.56),.05,.036,wood);
    }
    brackets(g,p(0,2.74),2.74,(b[0]-a[0])/L,(b[1]-a[1])/L);
    brackets(g,p(L,2.74),2.74,(a[0]-b[0])/L,(a[1]-b[1])/L);
    // 南北两侧设美人靠，留出东西方向的桥与出入口。
    if (Math.abs(a[1]-b[1])<.01) {
      g.joinery.beam(p(.10,.80),p(L-.10,.80),.36,.100,warm);
      g.joinery.beam(p(.09,1.23,.08),p(L-.09,1.23,.08),.091,.088,wood);
      for(let j=0;j<8;j++) {
        const u=lerp(.16,L-.16,j/7);
        g.joinery.beam(p(u,.82),p(u,1.22,.08),.047,.047,wood);
      }
      for(const u of [.25,L-.25]) g.joinery.beam(p(u,.77),p(u,.43),.09,.11,dark);
    }
  }
  pavilionRoof(g);
}

function addBridge(g) {
  const {x1,x2,z,width}=bridge,y=x=>bridgeHeight(x),w=width*.5,n=18;
  for(let i=0;i<n;i++) {
    const a=lerp(x1,x2,i/n),b=lerp(x1,x2,(i+1)/n)-.003;
    g.stone.quad([a,y(a),z+w],[b,y(b),z+w],[b,y(b),z-w],[a,y(a),z-w],ink('#b4bbaa',.9+rand()*.09));
    for(const s of [-1,1]){
      const low=u=>-.38+.70*Math.sin(Math.PI*u)**.60;
      g.stone.quad([a,low(i/n),z+s*w],[b,low((i+1)/n),z+s*w],[b,y(b),z+s*w],[a,y(a),z+s*w],
        ink('#929d90',.89+rand()*.12));
      g.stone.beam([a,y(a)+.022,z+s*w],[b,y(b)+.022,z+s*w],.12,.11,'#a8b1a1');
    }
  }
  for(const s of [-1,1]){
    for(let i=0;i<=4;i++){
      const x=lerp(x1+.08,x2-.08,i/4),zz=z+s*(w-.05),h=y(x);
      g.stone.box(x,h+.25,zz,.145,.52,.145,'#b2baaa');
      g.stone.box(x,h+.50,zz,.19,.065,.19,'#a1ae9e');
      g.stone.tube([[x,h+.54,zz],[x,h+.614,zz],[x,h+.673,zz]],[.088,.087,.038],
        '#b8beac',8);
      if(i===4) continue;
      const e=lerp(x1+.08,x2-.08,(i+1)/4);
      g.stone.beam([x,h+.38,zz],[e,y(e)+.38,zz],.10,.083,'#b5bcac');
      g.stone.beam([x,h+.14,zz],[e,y(e)+.14,zz],.070,.065,'#aab5a2');
    }
  }
}

function addCloister(g,hits) {
  for(let k=1;k<cloister.length;k++){
    const f=frame(cloister[k-1],cloister[k]),p=f.at,L=f.length,bays=Math.ceil(L/2.25);
    g.stone.beam(p(-.065,.171),p(L+.065,.171),1.87,.147,'#9ea594');
    const pavement=Math.ceil(L/.51);
    for(let i=0;i<pavement;i++){
      const a=L*i/pavement,b=L*(i+1)/pavement-.012;
      g.stone.beam(p(a,.244),p(b,.244),1.74,.022,ink('#a2ab99',.87+.14*rand()));
    }
    for(let side of [-1,1]){
      for(let j=0;j<=bays;j++){
        const u=L*j/bays,base=p(u,.25,.755*side);
        if(k>1 && j===0) continue;
        g.stone.box(base[0],.327,base[2],.23,.17,.23,'#9ba293');
        g.joinery.rod(p(u,.395,.755*side),p(u,2.46,.755*side),.074,wood,9);
        hits.push([base[0],base[2],.09]);
        for(const sign of [-1,1]) g.joinery.beam(p(u,2.07,.755*side),p(u+sign*.255,2.36,.755*side),.065,.078,warm);
      }
      g.joinery.beam(p(-.15,2.41,.755*side),p(L+.15,2.41,.755*side),.12,.15,wood);
      if(side<0) {
        g.joinery.beam(p(.035,1.04,.755*side),p(L-.035,1.04,.755*side),.089,.092,warm);
        g.joinery.beam(p(.04,.60,.755*side),p(L-.04,.60,.755*side),.067,.069,wood);
        for(let i=0,n=Math.ceil(L/.28);i<n;i++) {
          const a=i*L/n,b=(i+1)*L/n;
          g.joinery.beam(p(a,.62,.755*side),p(b,1.02,.755*side),.046,.034,wood);
          g.joinery.beam(p(b,.62,.755*side),p(a,1.02,.755*side),.046,.034,wood);
        }
      }
      const roofAt=(u,v)=>p(lerp(-.18,L+.18,u),2.54+.47*(1-v)**1.7
        +.15*(Math.abs(2*u-1)**5)*v*v,side*v*1.255);
      g.roof.surface(Math.ceil(L/.17),7,roofAt,(u,v)=>ink(clay,.90+.07*Math.cos(u*26)+.035*(1-v)));
      for(let i=0,n=Math.ceil((L+.36)/.18);i<=n;i++){
        const u=i/n,pts=Array.from({length:7},(_,j)=>{const a=roofAt(u,j/6);a[1]+=.023;return a;});
        g.tiles.tube(pts,.032,ink('#68716b',.81+.17*rand()),6);
        const e=pts.at(-1);
        const end=[e[0],e[1]-.028,e[2]];
        g.tiles.rod(e,end,.037,cap,6);
      }
      const eave=Array.from({length:14},(_,i)=>roofAt(i/13,1));
      g.joinery.tube(eave.map(v=>[v[0],v[1]-.075,v[2]]),.052,wood,6);
    }
    g.tiles.rod(p(-.22,3.04),p(L+.22,3.04),.078,cap,8);
  }
}

export function buildArchitecture(scene,cameraObstacles,hits) {
  rand=randomSource(89202);
  const g={wall:new GardenBatch(),roof:new GardenBatch(),tiles:new GardenBatch(),stone:new GardenBatch(),joinery:new GardenBatch()};
  moonGate(g);
  const shoulder=(u)=>2.17+.50*Math.exp(-((u/.93)**2));
  gardenWall(g,[-2.02,FRONT],[WEST,FRONT],shoulder,[[2.55,3.94],[5.87,7.06]]);
  gardenWall(g,[2.02,FRONT],[EAST,FRONT],shoulder,[[2.19,3.64],[5.77,7.12]]);
  gardenWall(g,[WEST,FRONT],[WEST,BACK],s=>2.16+.13*Math.sin(s*.42),[[5.11,6.48],[11.48,12.80]]);
  gardenWall(g,[EAST,FRONT],[EAST,BACK],s=>2.11+.12*Math.sin(s*.46+.6),[[3.8,5.1],[12.1,13.45]]);
  gardenWall(g,[WEST,BACK],[-1.05,BACK],s=>2.33+.07*Math.sin(s*.58),[[3.1,4.45]]);
  gardenWall(g,[1.05,BACK],[EAST,BACK],s=>2.37+.07*Math.cos(s*.56),[[5.1,6.45]]);
  addPavilion(g,hits);
  addBridge(g);
  addCloister(g,hits);
  cameraObstacles.push(g.wall.mesh(scene,'粉墙与月洞',grainMaterial('plaster')),
    g.roof.mesh(scene,'亭廊与墙脊的瓦面',matte()));
  g.tiles.mesh(scene,'筒瓦、滴水与翘脊',matte());
  g.joinery.mesh(scene,'亭榭木构与漏窗',matte());
  g.stone.mesh(scene,'石桥、台基与灰砖',grainMaterial('masonry'));
}
