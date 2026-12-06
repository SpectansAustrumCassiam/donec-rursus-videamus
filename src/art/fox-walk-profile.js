// First walk row and digitigrade feet from threejs-procedural-animals
// src/species/fox/motion.js (MIT). See THIRD-PARTY-LICENSES.
const G = (name, v, f, D, off, o) => ({ name, v, f, D, off, ...o });

export const FOX_WALK_SPEED = 0.8;
export const FOX_WALK = G('walk', 0.0, 1.1, 0.72, [0.25, 0.75, 0.0, 0.5], {
  liftF: 0.032, liftH: 0.027, bobF: 0.003, bobH: 0.003, flex: 0.0,
  lat: 0.05, fold: 1.0, heel: 35, tail: 0, drop: 0.0, width: 0.85,
});
export const FOX_FOOT_CURL = { front: 55, hind: 65 };
