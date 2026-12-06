import * as T from 'three';

const tileMeters = .4;
const subdivisions = 40; // 10 mm vertex spacing, under the 7 cm pawprint length.
const pagePixels = 64;
const atlasColumns = 20;
const atlasPixels = atlasColumns * pagePixels;
const directorySide = 400;
const directoryOffset = directorySide / 2;
const lifetime = 66;
const stampRadius = .049;

const lookup = /* glsl */ `
  uniform sampler2D winterPawPages, winterPawAtlas;
  uniform float winterPawTime;
  vec3 winterPawPage(vec2 p) {
    vec2 tile = floor(p / .4) + ${directoryOffset}.;
    if (any(lessThan(tile, vec2(0.))) || any(greaterThanEqual(tile, vec2(${directorySide}.)))) return vec3(0.);
    return texture2D(winterPawPages, (tile + .5) / ${directorySide}.).rgb;
  }
  vec2 winterPawDepth(vec2 p) {
    vec3 page = winterPawPage(p);
    if (page.b < .5) return vec2(0.);
    vec2 pagePixel = clamp(fract(p/.4) * ${pagePixels}., vec2(.5), vec2(${pagePixels - .5}));
    vec2 uv = (floor(page.rg * 255. + .5) * ${pagePixels}. + pagePixel) / ${atlasPixels}.;
    vec4 detail = texture2D(winterPawAtlas, uv);
    if (detail.a < .5) return vec2(0.);
    float born = dot(floor(detail.gb * 255. + .5), vec2(8., .03125));
    float age = mod(winterPawTime - born + 2048., 2048.);
    float fade = 1.-smoothstep(54.,66.,age);
    return vec2((detail.r - .125) * .030, max(0., detail.r - .125)) * fade;
  }
`;

const stampFragment = /* glsl */ `
  uniform vec2 localContact;
  uniform vec2 bearing;
  uniform vec2 timestamp;
  uniform float pawScale;
  varying vec2 stampUv;
  float pad(vec2 p, vec2 c, vec2 r) { return length((p-c)/r); }
  void main() {
    vec2 d = stampUv * .4 - localContact;
    vec2 p = vec2(dot(d, vec2(bearing.x, -bearing.y)), dot(d, -bearing.yx)) / pawScale;
    // One central pad and three forward-facing toe marks.
    float mainPad = pad(p, vec2(0., -.014), vec2(.020, .019));
    float left = pad(p, vec2(-.019, .018), vec2(.008,.010));
    float center = pad(p, vec2(0., .027), vec2(.008,.010));
    float right = pad(p, vec2(.019, .018), vec2(.008,.010));
    float shape = min(mainPad,min(left,min(center,right)));
    if (shape > 1.23) discard;
    float toe = .82 * (1.-smoothstep(.28,1.,min(left,min(center,right))));
    float inset = .84 * (1.-smoothstep(.28,1.,mainPad));
    float lip = .092 * smoothstep(.92,1.06,shape) * (1.-smoothstep(1.08,1.23,shape));
    gl_FragColor = vec4(.125 + max(inset,toe) - lip, timestamp, 1.);
  }
`;

// Index the rendered top surface once. Each replacement tile uses the rendered triangles
// for its undeformed heights, so its edges meet even a coarser or irregular snow field.
function makeSurfaceSampler(surface) {
  const position = surface.geometry.attributes.position;
  const index = surface.geometry.index;
  const vertices = [];
  const point = new T.Vector3();
  const bins = new Map();
  const binSize = 1.2;
  surface.updateWorldMatrix(true, false);
  for (let i=0; i<position.count; i++) {
    point.fromBufferAttribute(position,i).applyMatrix4(surface.matrixWorld);
    vertices.push([point.x,point.y,point.z]);
  }
  for (let i=0, count=index?.count ?? position.count; i<count; i+=3) {
    const a=vertices[index ? index.getX(i) : i];
    const b=vertices[index ? index.getX(i+1) : i+1];
    const c=vertices[index ? index.getX(i+2) : i+2];
    const dx=b[0]-a[0], dz=b[2]-a[2], ex=c[0]-a[0], ez=c[2]-a[2];
    const area=dx*ez-dz*ex;
    if (Math.abs(area)<1e-8) continue;
    const face=[a, b[1]-a[1], c[1]-a[1], dx, dz, ex, ez, 1/area];
    const minX=Math.floor(Math.min(a[0],b[0],c[0])/binSize);
    const maxX=Math.floor(Math.max(a[0],b[0],c[0])/binSize);
    const minZ=Math.floor(Math.min(a[2],b[2],c[2])/binSize);
    const maxZ=Math.floor(Math.max(a[2],b[2],c[2])/binSize);
    for (let z=minZ; z<=maxZ; z++) for (let x=minX; x<=maxX; x++) {
      const key=`${x}/${z}`;
      const existing=bins.get(key);
      if (existing) existing.push(face);
      else bins.set(key,[face]);
    }
  }
  return (x,z) => {
    const nearby=bins.get(`${Math.floor(x/binSize)}/${Math.floor(z/binSize)}`);
    let height;
    for (const [a, dy, ey, dx, dz, ex, ez, inverseArea] of nearby || []) {
      const u=((x-a[0])*ez-(z-a[2])*ex)*inverseArea;
      const v=(dx*(z-a[2])-dz*(x-a[0]))*inverseArea;
      if (u>=-1e-6 && v>=-1e-6 && u+v<=1.000001) height=Math.max(height ?? -Infinity,a[1]+u*dy+v*ey);
    }
    return height;
  };
}

/** Sparse paint-to-RenderTarget displacement, inspired by wacki/Unity-IndentShader.
 * GLSL, tile addressing and replacement mesh logic are written for this project.
 */
export function createWinterPawprints(scene,renderer,ground) {
  const directoryData=new Uint8Array(directorySide * directorySide * 4);
  const directory=new T.DataTexture(directoryData,directorySide,directorySide);
  directory.needsUpdate=true;
  directory.name='Fox pawprint tile directory';
  const target=new T.WebGLRenderTarget(atlasPixels,atlasPixels,{
    depthBuffer:false, stencilBuffer:false, minFilter:T.NearestFilter, magFilter:T.NearestFilter,
  });
  target.texture.name='Fox pawprint depth and settling time';
  target.scissorTest=true;
  const uniforms={
    winterPawPages:{value:directory}, winterPawAtlas:{value:target.texture}, winterPawTime:{value:0},
  };

  const patches=new T.Group();
  patches.name='Localized snow relief';
  scene.add(patches);
  const free=Array.from({length:atlasColumns*atlasColumns},(_,i)=>i);
  const pages=new Map();
  const pending=[];
  const savedClearColor=new T.Color();
  let surface, baseCompile, baseCache, baseKey, patchMaterial, sampleHeight;
  let time=0;

  const stampScene=new T.Scene();
  const camera=new T.Camera();
  const stampGeometry=new T.PlaneGeometry(2,2);
  const brushUniforms={
    localContact:{value:new T.Vector2()}, bearing:{value:new T.Vector2()},
    timestamp:{value:new T.Vector2()}, pawScale:{value:1},
  };
  const brush=new T.ShaderMaterial({
    depthTest:false, depthWrite:false, blending:T.NoBlending,
    uniforms:brushUniforms, fragmentShader:stampFragment,
    vertexShader:'varying vec2 stampUv; void main() { stampUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  });
  const quad=new T.Mesh(stampGeometry,brush);
  quad.frustumCulled=false;
  stampScene.add(quad);

  function decorate(material, replace) {
    material.customProgramCacheKey=()=>baseKey+(replace?'|fox-snowcut-fill':'|fox-snowcut-base');
    material.onBeforeCompile=function(shader, activeRenderer) {
      baseCompile.call(this,shader,activeRenderer);
      Object.assign(shader.uniforms,uniforms);
      const varying='varying vec2 winterPawXZ;\n';
      shader.vertexShader=varying+(replace?lookup:'')+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        winterPawXZ = (modelMatrix * vec4(position,1.)).xz;
        ${replace ? 'transformed.y -= winterPawDepth(winterPawXZ).x;' : ''}
      `);
      shader.fragmentShader=varying+lookup+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        ${replace
          ? 'diffuseColor.rgb *= 1.-winterPawDepth(winterPawXZ).y*vec3(.58,.47,.36);'
          : 'if (winterPawPage(winterPawXZ).b > .5) discard;'}
      `);
      if (replace) shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        float east = winterPawDepth(winterPawXZ + vec2(.00625,0.)).x - winterPawDepth(winterPawXZ - vec2(.00625,0.)).x;
        float north = winterPawDepth(winterPawXZ + vec2(0.,.00625)).x - winterPawDepth(winterPawXZ - vec2(0.,.00625)).x;
        normal = normalize(normal + mat3(viewMatrix) * vec3(east,0.,north) * 25.);
      `);
    };
    material.needsUpdate=true;
  }

  function attachSurface(mesh) {
    if (surface || !mesh?.geometry || !mesh.material || Array.isArray(mesh.material)) return;
    surface=mesh;
    sampleHeight=makeSurfaceSampler(mesh);
    baseCompile=mesh.material.onBeforeCompile;
    baseCache=mesh.material.customProgramCacheKey;
    baseKey=baseCache.call(mesh.material);
    patchMaterial=mesh.material.clone();
    decorate(mesh.material,false);
    decorate(patchMaterial,true);
  }

  function makeTile(x,z) {
    // One extra vertex row covers partial MSAA samples at the coarse tile cut.
    const side=tileMeters*(1+2/subdivisions);
    const geometry=new T.PlaneGeometry(side,side,subdivisions+2,subdivisions+2);
    geometry.rotateX(-Math.PI/2);
    geometry.translate((x+.5)*tileMeters,0,(z+.5)*tileMeters);
    const p=geometry.attributes.position;
    const hasSurface=new Uint8Array(p.count);
    for (let i=0; i<p.count; i++) {
      const wx=p.getX(i), wz=p.getZ(i);
      const h=sampleHeight(wx,wz);
      hasSurface[i]=h!==undefined;
      p.setY(i,h ?? ground(wx,wz));
    }
    const indices=[];
    for (let i=0; i<geometry.index.count; i+=3) {
      const a=geometry.index.getX(i), b=geometry.index.getX(i+1), c=geometry.index.getX(i+2);
      if (hasSurface[a]&&hasSurface[b]&&hasSurface[c]) indices.push(a,b,c);
    }
    if (!indices.length) { geometry.dispose();return null; }
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh=new T.Mesh(geometry,patchMaterial);
    mesh.receiveShadow=surface.receiveShadow;
    return mesh;
  }

  function expire(key,page) {
    patches.remove(page.mesh);
    page.mesh.geometry.dispose();
    directoryData[4*key+2]=0;
    pages.delete(key);
    free.push(page.slot);
    directory.needsUpdate=true;
  }

  function selectPage(slot) {
    const x=(slot%atlasColumns)*pagePixels, y=Math.floor(slot/atlasColumns)*pagePixels;
    target.scissor.set(x,y,pagePixels,pagePixels);
    target.viewport.copy(target.scissor);
    renderer.setRenderTarget(target);
  }

  function pageAt(x,z) {
    if (x < -directoryOffset || z < -directoryOffset || x >= directoryOffset || z >= directoryOffset) return;
    const key=x+directoryOffset+(z+directoryOffset)*directorySide;
    if (pages.has(key)) return pages.get(key);
    if (!free.length) {
      const [oldestKey,oldest]=pages.entries().next().value;
      expire(oldestKey,oldest);
    }
    const mesh=makeTile(x,z);
    if (!mesh) return;
    const slot=free.pop();
    selectPage(slot);
    renderer.clear(true,false,false);
    patches.add(mesh);
    const page={mesh,slot,touched:time};
    pages.set(key,page);
    directoryData.set([slot%atlasColumns,Math.floor(slot/atlasColumns),255,255],key*4);
    directory.needsUpdate=true;
    return page;
  }

  function stamp({x,z,heading,paw}) {
    if (surface && [x,z,heading].every(Number.isFinite)) pending.push({x,z,heading,paw});
  }

  function update(delta) {
    time+=delta;
    uniforms.winterPawTime.value=time%2048;
    for (const [key,page] of pages) {
      if (time-page.touched>lifetime) expire(key,page);
    }
    if (!pending.length) return;
    const previous=renderer.getRenderTarget();
    const previousFace=renderer.getActiveCubeFace();
    const previousLevel=renderer.getActiveMipmapLevel();
    const autoClear=renderer.autoClear;
    const alpha=renderer.getClearAlpha();
    renderer.getClearColor(savedClearColor);
    try {
      renderer.autoClear=false;
      renderer.setClearColor(0,0);
      const tick=Math.floor((time%2048)*32);
      brushUniforms.timestamp.value.set((tick>>8)/255,(tick&255)/255);
      for (const {x,z,heading,paw} of pending) {
        brushUniforms.bearing.value.set(Math.cos(heading),Math.sin(heading));
        brushUniforms.pawScale.value=typeof paw==='string'&&paw.startsWith('h') ? .93 : 1;
        for (let row=Math.floor((z-stampRadius)/tileMeters); row<=Math.floor((z+stampRadius)/tileMeters); row++) {
          for (let col=Math.floor((x-stampRadius)/tileMeters); col<=Math.floor((x+stampRadius)/tileMeters); col++) {
            const page=pageAt(col,row);
            if (!page) continue;
            page.touched=time;
            brushUniforms.localContact.value.set(x-col*tileMeters,z-row*tileMeters);
            selectPage(page.slot);
            renderer.render(stampScene,camera);
          }
        }
      }
    } finally {
      renderer.setRenderTarget(previous,previousFace,previousLevel);
      renderer.setClearColor(savedClearColor,alpha);
      renderer.autoClear=autoClear;
      pending.length=0;
    }
  }

  function dispose() {
    for (const [key,page] of pages) expire(key,page);
    if (surface) {
      surface.material.onBeforeCompile=baseCompile;
      surface.material.customProgramCacheKey=baseCache;
      surface.material.needsUpdate=true;
    }
    patches.removeFromParent();
    patchMaterial?.dispose();
    target.dispose();
    directory.dispose();
    stampGeometry.dispose();
    brush.dispose();
  }

  return {attachSurface,stamp,update,dispose};
}
