import { MathUtils, Raycaster, Vector2, Vector3 } from 'three';
import { foxArcOffset, steerFox } from './art/fox-steering.js';

const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight']);
const LOOK_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

// 角色的朝向取决于迈步方向，相机可以独立绕行，因此能从侧面看见狐狸醒来。
export class Explorer {
  constructor(camera, canvas, stick) {
    this.camera = camera;
    this.canvas = canvas;
    this.stick = stick;
    this.position = new Vector3();
    this.previous = new Vector3();
    this.pivot = new Vector3();
    this.eye = new Vector3();
    this.travel = new Vector3();
    this.stickInput = new Vector2();
    this.cameraRay = new Raycaster();
    this.hits = [];
    this.keys = new Set();
    this.enabled = false;
    this.roll = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.bindInput();
  }

  get locked() {
    return document.pointerLockElement === this.canvas;
  }

  place({ actor = null, ground, groundFollow = 1, obstacles = [], x, z, heading = 0, yaw = 0, pitch = 0.1,
    height = 0.98, distance = 3.1, side = 0, lead = 0.35, walkSpeed = 2.65, sprintMultiplier = 1.65,
    eye = 0.5, manualMovement = null, curvedSteering = false }) {
    if (this.camera.view?.enabled) this.camera.clearViewOffset();
    this.actor = actor;
    this.firstPerson = !actor;
    this.eyeHeight = eye;
    this.stride = 0;
    this.ground = ground;
    this.groundFollow = groundFollow;
    this.obstacles = obstacles;
    this.walkSpeed = walkSpeed;
    this.sprintMultiplier = sprintMultiplier;
    this.manualMovement = manualMovement;
    this.curvedSteering = curvedSteering;
    this.shot = { yaw, pitch, height, distance, side, lead };
    this.position.set(x, ground(x, z), z);
    this.previous.copy(this.position);
    if (actor) { actor.position.copy(this.position); actor.rotation.y = heading; }
    this.roll = 0;
    this.speed = 0;
    this.cameraDistance = Infinity;
    this.clearInput();
    this.updateCamera(0);
  }

  look(dx, dy) {
    this.shot.yaw -= dx;
    this.shot.pitch = this.firstPerson ? MathUtils.clamp(this.shot.pitch + dy, -1.15, 1.15)
      : MathUtils.clamp(this.shot.pitch + dy, -0.36, 0.98);
  }

  bindInput() {
    const canvas = this.canvas;
    window.addEventListener('keydown', (event) => {
      if (!this.enabled || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!WALK_KEYS.has(event.code) && !LOOK_KEYS.has(event.code)) return;
      event.preventDefault();
      this.keys.add(event.code);
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.clearInput());
    document.addEventListener('mousemove', (event) => {
      if (this.enabled && this.locked) this.look(event.movementX * 0.0024, event.movementY * 0.0024);
    });
    canvas.addEventListener('pointerdown', (event) => {
      if (!this.enabled || this.locked || this.drag || event.button !== 0) return;
      if (event.pointerType === 'touch') {
        const bounds = canvas.getBoundingClientRect();
        if (event.clientX < bounds.left + bounds.width * .42) return;
      }
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!this.enabled || this.drag?.id !== event.pointerId) return;
      this.look((event.clientX - this.drag.x) * 0.005, (event.clientY - this.drag.y) * 0.004);
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
    });
    canvas.addEventListener('lostpointercapture', (event) => {
      if (this.drag?.id === event.pointerId) this.drag = null;
    });

    const stick = this.stick;
    const moveStick = (event) => {
      if (event.pointerId !== this.stickId) return;
      this.stickInput.set((event.clientX - this.stickX) / 36, (event.clientY - this.stickY) / 36);
      this.stickInput.clampLength(0, 1);
      stick.style.setProperty('--dx', this.stickInput.x * 23 + 'px');
      stick.style.setProperty('--dy', this.stickInput.y * 23 + 'px');
    };
    stick.addEventListener('pointerdown', (event) => {
      if (!this.enabled || this.stickId != null) return;
      this.stickId = event.pointerId;
      stick.setPointerCapture(event.pointerId);
      const box = stick.getBoundingClientRect();
      this.stickX = box.left + box.width / 2;
      this.stickY = box.top + box.height / 2;
      moveStick(event);
    });
    stick.addEventListener('pointermove', moveStick);
    stick.addEventListener('lostpointercapture', () => this.resetStick());
  }

  resetStick() {
    this.stickId = null;
    this.stickInput.set(0, 0);
    this.stick.style.removeProperty('--dx');
    this.stick.style.removeProperty('--dy');
  }

  clearInput() {
    this.keys.clear();
    this.forwardSpeed = 0;
    this.manualMovement?.resetManual();
    if (this.drag && this.canvas.hasPointerCapture(this.drag.id)) this.canvas.releasePointerCapture(this.drag.id);
    if (this.stickId != null && this.stick.hasPointerCapture(this.stickId)) this.stick.releasePointerCapture(this.stickId);
    this.drag = null;
    this.resetStick();
  }

  update(delta, constrain) {
    this.speed = 0;
    this.previous.copy(this.position);
    if (this.enabled) {
      const step = this.manualMovement || this.curvedSteering ? Math.min(delta, .05) : delta;
      const key = (code) => Number(this.keys.has(code));
      this.look((key('ArrowRight') - key('ArrowLeft')) * step * 1.45,
        (key('ArrowDown') - key('ArrowUp')) * step * 0.9);
      const x = key('KeyD') - key('KeyA') + this.stickInput.x;
      const z = key('KeyS') - key('KeyW') + this.stickInput.y;
      const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const yaw = this.shot.yaw;
      this.travel.set(x * Math.cos(yaw) + z * Math.sin(yaw), 0, z * Math.cos(yaw) - x * Math.sin(yaw));
      this.travel.clampLength(0, 1);
      const maxSpeed = this.walkSpeed * (sprint ? this.sprintMultiplier : 1);
      let manual, arcHeading;
      if (this.manualMovement) {
        manual = this.manualMovement.moveManual(this.position, this.travel, this.actor.rotation.y, maxSpeed, step);
      } else {
        if (this.curvedSteering) {
          const heading = this.actor.rotation.y;
          const strength = this.travel.length();
          const desired = strength > 0 ? Math.atan2(-this.travel.x, -this.travel.z) : heading;
          const targetSpeed = strength * maxSpeed;
          this.forwardSpeed = MathUtils.damp(this.forwardSpeed, targetSpeed, strength > 0 ? 8.5 : 11, step);
          if (strength === 0 && this.forwardSpeed < .01) this.forwardSpeed = 0;
          arcHeading = steerFox(heading, desired, step);
          foxArcOffset(this.travel, heading, arcHeading, this.forwardSpeed * step);
        } else {
          this.travel.multiplyScalar(step * maxSpeed);
        }
        this.position.add(this.travel);
        constrain(this.position, this.previous);
      }
      const groundHeight = this.ground(this.position.x, this.position.z);
      const groundBlend = this.groundFollow === 1 ? 1 : 1 - (1 - this.groundFollow) ** (step * 60);
      this.position.y = MathUtils.lerp(this.position.y, groundHeight, groundBlend);
      const dx = this.position.x - this.previous.x;
      const dz = this.position.z - this.previous.z;
      this.speed = manual?.speed ?? Math.hypot(dx, dz) / Math.max(0.001, step);
      this.stride += this.speed * step;
      if (manual) {
        this.actor.rotation.y = manual.heading;
      } else if (arcHeading !== undefined) {
        this.actor.rotation.y = arcHeading;
      } else if (this.actor && this.speed > 0.02) {
        const angle = Math.atan2(-dx, -dz) - this.actor.rotation.y;
        const shortest = Math.atan2(Math.sin(angle), Math.cos(angle));
        this.actor.rotation.y += shortest * (1 - Math.exp(-11 * step));
      }
      this.actor?.position.copy(this.position);
    }
    this.updateCamera(delta);
  }

  updateCamera(delta) {
    if (this.firstPerson) {
      // 镜头就是眼睛：眼高固定，小跑时有轻微起伏。
      const camera = this.camera;
      const sway = Math.min(1, this.speed / Math.max(0.1, this.walkSpeed));
      const bob = Math.sin(this.stride * 8.5) * 0.011 * sway;
      camera.position.set(this.position.x, this.position.y + this.eyeHeight + bob, this.position.z);
      camera.rotation.order = 'YXZ';
      camera.rotation.set(-this.shot.pitch, this.shot.yaw, this.roll);
      camera.updateMatrixWorld();
      return;
    }
    const { yaw, pitch, height, distance, side, lead } = this.shot;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    this.pivot.copy(this.position);
    this.pivot.x += side * cos - lead * sin;
    this.pivot.z -= side * sin + lead * cos;
    this.pivot.y += height;
    this.eye.set(sin * Math.cos(pitch), Math.sin(pitch), cos * Math.cos(pitch));
    const narrow = MathUtils.clamp(1.08 - this.camera.aspect, 0, 0.7);
    let available = distance * (1 + narrow * 0.47);
    // 相机穿过月洞门时先收近，再逐渐拉回。只检测会遮挡镜头的实体。
    if (this.obstacles.length) {
      this.cameraRay.set(this.pivot, this.eye);
      this.cameraRay.far = available + 0.12;
      this.hits.length = 0;
      this.cameraRay.intersectObjects(this.obstacles, false, this.hits);
      if (this.hits.length) available = Math.max(0.18, this.hits[0].distance - 0.12);
    }
    this.cameraDistance = Math.min(available,
      MathUtils.damp(this.cameraDistance === Infinity ? available : this.cameraDistance, available, 6, delta));
    const camera = this.camera;
    camera.position.copy(this.pivot).addScaledVector(this.eye, this.cameraDistance);
    camera.position.y = Math.max(camera.position.y, this.ground(camera.position.x, camera.position.z) + 0.15);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.pivot);
    camera.rotateZ(this.roll);
    // 凝视判定发生在本帧渲染之前，必须使用移动后的相机矩阵。
    camera.updateMatrixWorld();
  }
}
