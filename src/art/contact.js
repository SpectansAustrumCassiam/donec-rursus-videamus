import * as T from 'three';

// 贴地阴影随坡面弯曲；日光投影以外，身体紧贴草地或沙面处仍有柔和的暗部。
export function groundShadow(scene, actor, ground, radiusX, radiusZ) {
  const geometry = new T.PlaneGeometry(2, 2, 5, 7);
  geometry.rotateX(-Math.PI / 2);
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    uniforms: { color: { value: new T.Color('#302827') } },
    vertexShader: `varying vec2 paper;
      void main(){paper=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 paper;uniform vec3 color;
      void main(){
        float d=dot(paper,paper); float ink=exp(-3.2*d)*(1.-smoothstep(.55,1.,d));
        gl_FragColor=vec4(color,.32*ink);
        #include <colorspace_fragment>
      }`,
  });
  const shade = new T.Mesh(geometry, material);
  shade.frustumCulled = false;
  scene.add(shade);
  const points = geometry.attributes.position, uv = geometry.attributes.uv;
  let lastX, lastZ, lastAngle;
  return () => {
    const { x, z } = actor.position, angle = actor.rotation.y;
    if (x === lastX && z === lastZ && lastAngle === angle) return;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    for (let i = 0; i < points.count; i++) {
      const lx = (uv.getX(i) * 2 - 1) * radiusX;
      const lz = (1 - uv.getY(i) * 2) * radiusZ;
      const xx = x + lx * cos + lz * sin, zz = z + lz * cos - lx * sin;
      points.setXYZ(i, xx, ground(xx, zz) + 0.011, zz);
    }
    points.needsUpdate = true;
    lastX = x; lastZ = z; lastAngle = angle;
  };
}
