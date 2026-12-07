import { Raycaster, Vector3 } from 'three';

const range = 2.5;
const focusWidth = .36;
const focusHeight = .55;

// Each scene supplies a stable action with a ground anchor and a visible focus point.
export class InteractionTargeting {
  constructor() {
    this.screen = new Vector3();
    this.eye = new Vector3();
    this.direction = new Vector3();
    this.forward = new Vector3();
    this.ray = new Raycaster();
    this.hits = [];
  }

  find(player, targets = []) {
    let nearest = null;
    let nearestSquared = range ** 2;
    player.camera.getWorldDirection(this.forward);
    for (const target of targets) {
      const dx = target.anchor.x - player.position.x;
      const dz = target.anchor.z - player.position.z;
      const squared = dx * dx + dz * dz;
      // An orbiting camera can still see a target behind the actor's view direction.
      if (dx * this.forward.x + dz * this.forward.z < 0) continue;
      if (squared > nearestSquared || !target.available() || !this.inView(player.camera, target)) continue;
      nearest = target;
      nearestSquared = squared;
    }
    return nearest;
  }

  inView(camera, { focus, blockers, wideTouchFocus: touch }) {
    const projected = this.screen.copy(focus).project(camera);
    const centered = Math.abs(projected.x) <= (touch ? .70 : focusWidth)
      && Math.abs(projected.y) <= (touch ? .79 : focusHeight);
    if (!centered || projected.z < -1 || projected.z > 1) return false;
    if (!blockers?.length) return true;

    camera.getWorldPosition(this.eye);
    const direction = this.direction.subVectors(focus, this.eye);
    const distance = direction.length();
    this.ray.set(this.eye, direction.multiplyScalar(1 / distance));
    this.ray.near = camera.near;
    this.ray.far = distance;
    this.ray.layers.mask = camera.layers.mask;
    this.hits.length = 0;
    this.ray.intersectObjects(blockers, true, this.hits);
    return this.hits.length === 0;
  }
}
