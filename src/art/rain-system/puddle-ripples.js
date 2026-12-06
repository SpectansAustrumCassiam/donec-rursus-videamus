// Adapted from RainSystemThreeJS, src/main.js, 6d13106 (MIT).
// The original expanding, independently seeded rings and finite-difference normal.
export const RAIN_RIPPLES = /* glsl */ `
uniform vec3 uWind;
uniform float uRainRipple, uRippleScale, uRippleSpeed, uRippleDensity;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

float rippleField(vec2 uv) {
  vec2 g = floor(uv);
  vec2 f = fract(uv);
  float h = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 id = g + o;
      float r = hash21(id);
      float life = uTime * uRippleSpeed + r;
      float cycle = floor(life);
      float t = fract(life);
      float roll = hash21(id + cycle * 1.7 + 0.31);
      float spawn = step(1.0 - uRippleDensity, roll);
      vec2 c = o + vec2(hash21(id + cycle * 2.3 + 0.11),
                        hash21(id + cycle * 3.7 + 0.83));
      float d = length(f - c);
      float radius = t * 0.7;
      float band = exp(-pow((d - radius) * 10.0, 2.0));
      float env = sin(t * 3.14159);
      h += sin((d - radius) * 50.0) * band * env * spawn;
    }
  }
  return h;
}

vec3 puddleRippleNormal(vec2 worldXZ) {
  vec2 drift = uWind.xz * uTime * 0.05;
  vec2 uv = worldXZ * uRippleScale + drift;
  float e = 0.05;
  float h0 = rippleField(uv);
  float hx = rippleField(uv + vec2(e, 0.0));
  float hz = rippleField(uv + vec2(0.0, e));
  vec2 grad = vec2(hx - h0, hz - h0) / e;
  return normalize(vec3(-grad.x * uRainRipple, 1.0, -grad.y * uRainRipple));
}
`;
