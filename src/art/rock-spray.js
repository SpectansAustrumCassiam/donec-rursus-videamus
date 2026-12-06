// Fine sunset sea-spray droplets bursting off offshore water rocks when larger
// swells strike them, then falling back into the sea.
import * as T from 'three';

const PARTICLES_PER_ROCK = 48;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRockSpray(scene, { reefs, clock, sun, swellGLSL }) {
  const rnd = mulberry32(88421);
  const count = reefs.length * PARTICLES_PER_ROCK;
  const origins = new Float32Array(count * 3); // rock center x, z, radius
  const velocities = new Float32Array(count * 3); // vx, vy, vz
  const timings = new Float32Array(count * 4); // period, phaseOffset, lifeDuration, dropletSize

  let idx = 0;
  for (let r = 0; r < reefs.length; r++) {
    const [rx, rz, radX, height, radZ] = reefs[r];
    const rockPhase = rnd() * 2.5;
    const basePeriod = 2.35 + rnd() * 0.55; // 2.35 - 2.90s surge cycle
    for (let i = 0; i < PARTICLES_PER_ROCK; i++) {
      // Concentrate spray on the wave-facing sides with natural spread around the rock.
      const angle = rnd() * Math.PI * 2;
      const edgeScale = 0.72 + rnd() * 0.34;
      const ox = rx + Math.cos(angle) * radX * edgeScale;
      const oz = rz + Math.sin(angle) * radZ * edgeScale;
      const outSpeed = 0.35 + rnd() * 0.85;
      const upSpeed = 1.15 + rnd() * 1.45 + height * 0.35;

      origins[idx * 3] = ox;
      origins[idx * 3 + 1] = 0.02 + rnd() * 0.08;
      origins[idx * 3 + 2] = oz;

      velocities[idx * 3] = Math.cos(angle) * outSpeed;
      velocities[idx * 3 + 1] = upSpeed;
      velocities[idx * 3 + 2] = Math.sin(angle) * outSpeed;

      timings[idx * 4] = basePeriod;
      timings[idx * 4 + 1] = rockPhase + rnd() * 0.42;
      timings[idx * 4 + 2] = 0.75 + rnd() * 0.55; // brief burst & fall back down
      timings[idx * 4 + 3] = 0.022 + rnd() * 0.032; // 2.2 - 5.4cm fine droplets
      idx++;
    }
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(origins, 3));
  geometry.setAttribute('aVelocity', new T.BufferAttribute(velocities, 3));
  geometry.setAttribute('aTiming', new T.BufferAttribute(timings, 4));

  const vertexShader = /* glsl */ `
    attribute vec3 aVelocity;
    attribute vec4 aTiming;
    uniform float uTime;
    uniform vec3 uSun;
    varying float vAlpha;
    varying float vWarm;
    ${swellGLSL}

    void main() {
      float period = aTiming.x;
      float phaseOff = aTiming.y;
      float life = aTiming.z;
      float dropletMeters = aTiming.w;

      float cycleTime = uTime + phaseOff;
      float age = mod(cycleTime, period);
      float launchTime = uTime - age;

      // Sample real swell height at this rock when the splash launched:
      // big waves produce spray, small waves/troughs produce none.
      vec2 sl;
      vec3 waveAtLaunch = odSwell(position.xz, launchTime, 1.0, 0.0, sl);
      float wavePower = smoothstep(0.06, 0.34, waveAtLaunch.y);

      float u = age / life;
      float sprayWeight = step(0.0, u) * step(u, 1.0) * wavePower;

      // Ballistic spray arc: shoots up and outward, then falls back down under gravity.
      float gravity = 6.2;
      vec3 vel = aVelocity * mix(0.55, 1.15, wavePower);
      vec3 pos = position;
      pos.y += max(0.0, waveAtLaunch.y * 0.65);
      pos += vel * age;
      pos.y -= 0.5 * gravity * age * age;

      // Hide droplets once they fall below the local water surface.
      float aboveWater = smoothstep(-0.04, 0.06, pos.y - waveAtLaunch.y * 0.4);
      float fadeIn = smoothstep(0.0, 0.14, u);
      float fadeOut = 1.0 - smoothstep(0.35, 1.0, u);
      vAlpha = sprayWeight * aboveWater * fadeIn * fadeOut * 0.36;

      vec3 toCam = normalize(cameraPosition - pos);
      vWarm = pow(max(dot(-toCam, normalize(uSun)), 0.0), 2.0);

      vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
      float dist = max(-mvPos.z, 0.5);
      gl_PointSize = clamp(dropletMeters * 780.0 / dist, 1.5, 16.0) * step(0.005, vAlpha);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const fragmentShader = /* glsl */ `
    varying float vAlpha;
    varying float vWarm;

    void main() {
      if (vAlpha <= 0.005) discard;
      vec2 uv = gl_PointCoord * 2.0 - 1.0;
      float r2 = dot(uv, uv);
      if (r2 > 1.0) discard;
      // Soft misty droplet falloff, never a hard square or white block.
      float dotSoft = exp(-r2 * 4.5) * (1.0 - r2);
      vec3 coolFoam = vec3(0.96, 0.97, 0.98); // #F5F8FA tinted slightly blue
      vec3 warmTint = vec3(1.00, 0.91, 0.80); // subtle sunset warmth
      vec3 col = mix(coolFoam, warmTint, 0.22 + 0.30 * vWarm);
      gl_FragColor = vec4(col, vAlpha * dotSoft);
    }
  `;

  const material = new T.ShaderMaterial({
    uniforms: {
      uTime: clock,
      uSun: { value: sun },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  });

  const points = new T.Points(geometry, material);
  points.name = '礁石浪花水雾';
  points.frustumCulled = false;
  points.renderOrder = 3;
  scene.add(points);
  return points;
}
