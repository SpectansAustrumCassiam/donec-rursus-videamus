import { buildArchitecture } from './garden-architecture.js';
import { clamp } from './garden-geometry.js';
import { BACK, EAST, FRONT, WEST, buildLandscape, ground, onBridge, pondDistance } from './garden-land.js';
import { addMeadow } from './garden-meadow.js';
import { plantGrove } from './garden-grove.js';
import { addStones } from './garden-stones.js';

const personRadius=.215;

function keepWall(position,previous,z,gap) {
  const depth=.183+personRadius;
  if(Math.max(previous.z,position.z)<z-depth || Math.min(previous.z,position.z)>z+depth) return;
  const crossing=(previous.z-z)*(position.z-z)<=0;
  const t=crossing && previous.z!==position.z ? (previous.z-z)/(previous.z-position.z):1;
  const x=previous.x+(position.x-previous.x)*t;
  if(Math.abs(x)<=gap && Math.abs(position.x)<=gap) return;
  if(Math.abs(previous.z-z)<depth && Math.abs(previous.x)<=gap && Math.abs(position.z-z)<depth) {
    position.x=clamp(position.x,-gap,gap);
    return;
  }
  position.z=z+(previous.z>=z?depth:-depth);
}

export function buildGarden(scene) {
  const time={value:0},cameraObstacles=[],rocksAndPosts=[];
  buildLandscape(scene,time);
  buildArchitecture(scene,cameraObstacles,rocksAndPosts);
  addStones(scene,cameraObstacles,rocksAndPosts);
  addMeadow(scene,time);
  plantGrove(scene,time,rocksAndPosts,cameraObstacles);

  const dry=(x,z)=> onBridge(x,z,-.075) || pondDistance(x,z)>1.055;
  return {
    ground, cameraObstacles,
    constrain(position,previous) {
      const inCourtyard=position.z<FRONT-.33;
      position.x=clamp(position.x,inCourtyard?WEST+.40:-14.25,inCourtyard?EAST-.40:14.25);
      position.z=clamp(position.z,-21.4,17.8);
      keepWall(position,previous,FRONT,.72);
      keepWall(position,previous,BACK,.825);
      // 岸边保留沿切线行走的分量；横跨池水时以石桥桥面为准。
      if(!dry(position.x,position.z)) {
        if(dry(position.x,previous.z)) position.z=previous.z;
        else if(dry(previous.x,position.z)) position.x=previous.x;
        else {position.x=previous.x;position.z=previous.z;}
      }
      for(const [cx,cz,r] of rocksAndPosts) {
        const dx=position.x-cx,dz=position.z-cz,bound=r+personRadius,distSq=dx*dx+dz*dz;
        if(distSq>=bound*bound) continue;
        const dist=Math.sqrt(distSq);
        if(dist<.00001) {position.x=previous.x;position.z=previous.z;}
        else {position.x=cx+dx/dist*bound;position.z=cz+dz/dist*bound;}
      }
    },
    update(delta) {time.value+=delta;},
  };
}
