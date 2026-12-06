import * as T from 'three';

// The cloud deck adapts the separation of bank layout, billow relief and
// Beer–Lambert ray integration in Halo Above the Clouds src/clouds.js (MIT).
// The 3D tile, compact lighting and depth compositing are local to this scene.
const fullscreen = /* glsl */ `
  varying vec2 uvScreen;
  void main() {
    uvScreen = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

function makeNoiseVolume() {
  // A periodic Worley tile gives the cloud natural cells without evaluating
  // nearest-point distances in the raymarch.
  const size = 48;
  const period = 6;
  const offset = new Float32Array(period ** 3 * 3);
  let seed = 90213;
  for (let i = 0; i < offset.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    offset[i] = .17 + .66 * seed / 4294967296;
  }
  const bytes = new Uint8Array(size ** 3);
  const wrap = x => (x + period) % period;
  for (let k = 0; k < size; k++) {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const x = (i+.5)*period/size, y = (j+.5)*period/size, z = (k+.5)*period/size;
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        let nearest = 2;
        for (let c = iz-1; c <= iz+1; c++) {
          for (let b = iy-1; b <= iy+1; b++) {
            for (let a = ix-1; a <= ix+1; a++) {
              const n = (wrap(a) + period * (wrap(b) + period * wrap(c))) * 3;
              const dx = a + offset[n] - x, dy = b + offset[n+1] - y, dz = c + offset[n+2] - z;
              nearest = Math.min(nearest, dx*dx + dy*dy + dz*dz);
            }
          }
        }
        bytes[i + size * (j + size*k)] = Math.round(255 * Math.max(0, 1 - Math.sqrt(nearest)/1.05));
      }
    }
  }
  const texture = new T.Data3DTexture(bytes, size, size, size);
  texture.format = T.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const fragment = /* glsl */ `
  out vec4 cloudOutput;
  varying vec2 uvScreen;
  uniform sampler2D worldDepth;
  uniform highp sampler3D billowNoise;
  uniform mat4 invProjection, cameraWorld;
  uniform vec3 cameraOrigin, sun;
  uniform float clock, centerY;

  const float ceiling = -7.;
  const float tau = 6.2831853;

  float field(vec3 p) { return texture(billowNoise,p).r; }
  float swellHeight(vec2 p, float bank) {
    // Crosswind changes the timing of each crest so the waves split into
    // banks and curl over the troughs as they pass.
    float alongWind = dot(p,vec2(.921,-.389));
    float acrossWind = dot(p,vec2(.389,.921));
    float swell = sin(alongWind*tau/89. + 2.6*(bank-.5)
      + .88*sin(acrossWind*tau/164.));
    float crossSwell = sin((alongWind*.76 + acrossWind*.65)*tau/57.
      - clock*.081 + 3.2*bank);
    return (8.1*swell + 3.5*crossSwell + 3.9*swell*swell)
      * mix(.69,1.17,smoothstep(.23,.70,bank));
  }

  float cloudDensity(vec3 world, out float altitude) {
    vec3 p = world - vec3(clock*3.1,0.,-clock*1.31);
    float bank = field(vec3(p.x*.00063,.37,p.z*.00059));
    float swell = swellHeight(p.xz, bank);
    // Larger cells roll into the rising side of each wave. A finer octave
    // breaks up their edges while the dense low bank fills the troughs.
    vec3 q = vec3(p.x, p.y - swell*.72, p.z) * vec3(.00148,.00362,.00131);
    float roll = field(q + vec3(0.,clock*.0108,0.));
    float detail = field(q*3.2 + vec3(.19,-clock*.0147,.47));
    float wisps = field(q*7.4 + vec3(.55,-clock*.021,.18));
    float billows = roll*.56 + detail*.33 + wisps*.11;
    float top = centerY + 83. + bank*48. + roll*23. + detail*21. + wisps*6. + swell;
    // Keep the highest crowns below the cliff without flattening their tips.
    float cap = top-ceiling;
    top = .5*(top+ceiling-sqrt(cap*cap+24.));
    float bottom = centerY - 159.;
    altitude = clamp((world.y-bottom)/(top-bottom),0.,1.);
    float volume = smoothstep(bottom,bottom+68.,world.y) *
      (1.-smoothstep(top-12.,top,world.y));
    float puffs = smoothstep(.34,.72,billows + bank*.12);
    float baseTop = centerY + 47. + bank*21.;
    float base = smoothstep(bottom+4.,bottom+50.,world.y) *
      (1.-smoothstep(baseTop-33.,baseTop,world.y));
    return .051*base + .159*puffs*volume;
  }

  void main() {
    cloudOutput = vec4(0.);
    vec2 plane = uvScreen*2.-1.;
    float depth = texture(worldDepth,uvScreen).r;
    vec4 point = invProjection * vec4(plane,depth*2.-1.,1.);
    vec3 worldOffset = mat3(cameraWorld)*(point.xyz/point.w);
    float sceneDistance = length(worldOffset);
    vec3 ray = worldOffset/max(sceneDistance,.001);
    // Clouds stay below the walkable platform; end the march against scene
    // depth, so the cliff hides them instead of being covered by a decal.
    if (sceneDistance < 90. || ray.y > .045) return;
    float safeY = min(ray.y,-.0001);
    float enter = max(0., (ceiling-cameraOrigin.y)/safeY);
    float end = min(min(sceneDistance, 3300.), (centerY-159.-cameraOrigin.y)/safeY);
    // Merge the low-angle deck into the distance above the optical horizon.
    // Only uncovered sky uses this tail, and the sun above it remains clear.
    float horizonDistance = smoothstep(-.034,.005,ray.y);
    float horizonWeight = depth >= .999999
      ? mix(.92,.98,horizonDistance)*(1.-smoothstep(.002,.041,ray.y)) : 0.;
    vec3 distantDeck = mix(vec3(.65,.75,.86),vec3(1.08,1.01,.91),pow(max(dot(ray,sun),0.),5.));
    if (end <= enter || ray.y >= 0.) { cloudOutput = vec4(distantDeck*horizonWeight,horizonWeight); return; }
    float interval = end-enter;
    float transmittance = 1.;
    vec3 volume = vec3(0.);
    vec3 cloudSun = normalize(vec3(sun.x, max(sun.y,.19)+.16, sun.z));
    float face = max(dot(ray, sun),0.);
    vec3 sunLight = vec3(1.37,1.11,.79)*(.76 + .22*pow(face,8.));
    const int steps = 96;
    float walked = 0.;
    for (int i=0;i<steps;i++) {
      if (walked >= interval || transmittance < .014) break;
      // Integrate at the center of shorter segments to resolve thin cloud
      // rims. A wider step skips those rims at grazing angles and leaves
      // screen-aligned bands as neighboring rays miss the same layer.
      float stride = min(interval-walked,clamp(1.16+(enter+walked)*.0117,1.5,38.));
      float t = enter + walked + stride*.5;
      walked += stride;
      vec3 position = cameraOrigin + ray*t;
      float altitude;
      float density = cloudDensity(position, altitude);
      if (density < .00015) continue;
      float unused;
      float shade = min(77.*cloudDensity(position+cloudSun*9.,unused)
        + 64.*cloudDensity(position+cloudSun*29.,unused), 4.);
      float sunlight = .095 + .905*exp(-shade);
      float alpha = 1.-exp(-density*stride);
      vec3 indirect = mix(vec3(.125,.184,.273),vec3(.406,.47,.562),altitude);
      vec3 light = indirect + sunLight*sunlight;
      float haze = smoothstep(560.,1960.,t)*.66;
      light = mix(light,distantDeck,haze);
      volume += light*alpha*transmittance;
      transmittance *= (1.-alpha);
    }
    volume += distantDeck*horizonWeight*transmittance;
    cloudOutput = vec4(volume, 1.-transmittance*(1.-horizonWeight));
  }
`;

export function createWinterClouds(centerY, sun, clock) {
  const noise = makeNoiseVolume();
  const target = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false,
  });
  const uniforms = {
    worldDepth: { value: null }, billowNoise: { value: noise },
    invProjection: { value: new T.Matrix4() }, cameraWorld: { value: new T.Matrix4() },
    cameraOrigin: { value: new T.Vector3() }, sun: { value: sun }, clock, centerY: { value: centerY },
  };
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
  const material = new T.ShaderMaterial({ glslVersion: T.GLSL3, uniforms, vertexShader: fullscreen,
    fragmentShader: fragment, depthTest: false, depthWrite: false, toneMapped: false, blending: T.NoBlending });
  const quad = new T.Mesh(geometry, material);
  quad.frustumCulled = false;
  const camera = new T.Camera();

  return {
    render(renderer, view, depth, width, height) {
      const w = Math.max(1, Math.round(width*.31)), h = Math.max(1, Math.round(height*.31));
      if (w !== target.width || h !== target.height) target.setSize(w,h);
      uniforms.worldDepth.value = depth;
      uniforms.invProjection.value.copy(view.projectionMatrixInverse);
      uniforms.cameraWorld.value.copy(view.matrixWorld);
      uniforms.cameraOrigin.value.setFromMatrixPosition(view.matrixWorld);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(quad,camera);
      renderer.setRenderTarget(previous);
      return target.texture;
    },
    dispose() { target.dispose(); material.dispose(); geometry.dispose(); noise.dispose(); },
  };
}
