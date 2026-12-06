// Ultra-Water OceanSurface.js SWASH_GLSL (MIT): sinusoidal run-up/backwash and
// exponential drying since the receding front uncovered each point.
// Ocean Drive surf.js (MIT): alongshore phase offsets and varying bore reach.
export const crimsonSwash = /* glsl */ `
  const float SWASH_PERIOD = 7.;
  const float SWASH_UPRUSH = 2.1;
  const float SWASH_HOLD = 1.;
  const float SWASH_RETREAT = SWASH_UPRUSH + SWASH_HOLD;
  const float SWASH_BETWEEN_WAVES = 1.;
  const float SWASH_REST_START = SWASH_PERIOD - SWASH_BETWEEN_WAVES;
  const float SWASH_BACKWASH = SWASH_REST_START - SWASH_RETREAT;
  const float SWASH_QUARTER_TURN = 1.5707963268;
  const float SWASH_LANDWARD_LIMIT = 3.4;
  const float SWASH_FOAM_WIDTH = .5;
  const float LOW_WATER = -.24;
  const float BEACH_SLOPE = .106;

  float swashHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float swashNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3. - 2. * f);
    return mix(mix(swashHash(i), swashHash(i + vec2(1., 0.)), u.x),
      mix(swashHash(i + vec2(0., 1.)), swashHash(i + 1.), u.x), u.y);
  }

  float swashReach(float alongshore, float bore) {
    float grouping = swashNoise(vec2(alongshore * .24, bore * .63 + 12.));
    float lobes = swashNoise(vec2(alongshore * .81 + 2., bore * .86));
    return 2. + .62 * grouping + .38 * lobes;
  }

  float wetFromBore(float shore, float reach, float elapsed, float alongshore, float bore) {
    float edgeWobble = (swashNoise(vec2(alongshore * 2.1 + 1.3, bore * 1.7)) - .5) * .18
      + (swashNoise(vec2(alongshore * 5.3 + 4.1, bore * 3.1)) - .5) * .08;
    float localReach = max(LOW_WATER + .1, reach + edgeWobble);
    float height = clamp((shore - LOW_WATER) / (localReach - LOW_WATER), 0., 1.);
    float uprush = SWASH_UPRUSH * asin(height) / SWASH_QUARTER_TURN;
    float recession = SWASH_RETREAT + SWASH_BACKWASH * pow(max(0., 1. - height), 1. / 1.85);
    float contact = smoothstep(0., .14, elapsed - uprush);
    float drySeconds = max(0., elapsed - recession);
    float reached = 1. - smoothstep(localReach - .12, localReach + .03, shore);
    return contact * reached * exp(-drySeconds / 4.8);
  }

  // x: front's signed reach inland, y: thickness, z: residual moisture, w: flow.
  vec4 swashAt(vec2 p, float time, float shore) {
    if (shore < -1.52 || shore > SWASH_LANDWARD_LIMIT) return vec4(LOW_WATER, 0., 0., 0.);
    float alongshore = p.x;
    float arrival = (swashNoise(vec2(alongshore * .25, 7.)) - .5) * 1.12
      + (swashNoise(vec2(alongshore * .72 + 3., 17.)) - .5) * .52;
    float cycle = (time + arrival) / SWASH_PERIOD;
    float bore = floor(cycle), elapsed = fract(cycle) * SWASH_PERIOD;
    float reach = swashReach(alongshore, bore);
    float previousReach = swashReach(alongshore, bore - 1.);
    // Accelerating seaward retreat from the crest so backwash visibly speeds up toward the sea.
    float rising = clamp(elapsed / SWASH_UPRUSH, 0., 1.);
    float falling = clamp((elapsed - SWASH_RETREAT) / SWASH_BACKWASH, 0., 1.);
    float profile = sin(rising * SWASH_QUARTER_TURN) * (1. - pow(falling, 1.85));
    float front = mix(LOW_WATER, reach, profile);
    float thickness = max(front - shore, 0.) * BEACH_SLOPE;
    float wet = max(wetFromBore(shore, reach, elapsed, alongshore, bore),
      wetFromBore(shore, previousReach, elapsed + SWASH_PERIOD, alongshore, bore - 1.));
    wet = mix(wet, 1., smoothstep(0., .015, thickness));
    float flow = 1. - smoothstep(SWASH_UPRUSH - .21, SWASH_UPRUSH, elapsed)
      - smoothstep(SWASH_RETREAT, SWASH_RETREAT + .42, elapsed);
    flow *= 1. - smoothstep(SWASH_REST_START - .35, SWASH_REST_START, elapsed);
    return vec4(front, thickness, wet, flow);
  }

  // Ocean Drive beach.js swashSheet: keep the wash on the bed and thin it as it drains.
  float swashSheetDepth(float behindFront, float flow) {
    float fresh = mix(.35, 1., smoothstep(-1., 0., flow));
    return .003 + .009 * smoothstep(0., .56, behindFront) * fresh;
  }

  // Nearshore section of beachGround, limited to the band reached by the film.
  float swashBeachHeight(vec2 p, float shore) {
    if (shore < 0.) return shore * .16;
    return shore * BEACH_SLOPE + smoothstep(.4, 4.2, shore)
      * (.070 * sin(p.x * .61 + p.y * .31) + .035 * cos(p.y * .68));
  }
`;
