import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createRenderGate } from '../art/source-gltf.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { buildWinterLandscape, cliffEdge, isOnWinterGround, winterGround, winterTrailEnd } from '../art/winter-landscape.js';
import { createWinterFlakes } from '../art/winter-flakes.js';
import { addWinterHeroMaple } from '../art/winter-hero-maple.js';
import { createWinterPawprints } from '../art/winter-pawprints.js';
import { createWinterAccents } from '../art/winter-accents.js';
import { createWinterStoat } from '../art/winter-stoat.js';
import { createWinterStoatProps } from '../art/winter-stoat-props.js';
import { createFoxButtonPress } from '../art/fox-button-press.js';
import { createBranchPortal } from '../art/cup-branch-end.js';
import './snow-caption.css';

const SEVEN_EGG_DESTINATION = 'kongshui';
const EGG_COUNT = 7;

export function createSnow(context) {
  const { player, renderer, reducedMotion, hud, goTo, cupJourney } = context;
  const scene = new T.Scene();
  scene.name = '云海雪峰红树';
  const hero = addWinterHeroMaple(scene, winterGround, isOnWinterGround);
  const world = buildWinterLandscape(scene, reducedMotion, hero.origin);
  const stoat = createWinterStoat();
  stoat.position.copy(world.statuePerch);
  stoat.rotation.y = -.63;
  scene.add(stoat);
  const caption = document.createElement('p');
  caption.id = 'winter-stoat-caption';
  caption.textContent = '你作为狐狸存在的话我就要作为雪貂存在';
  const legend = document.createElement('p');
  legend.id = 'winter-steel-egg-caption';
  legend.textContent = '传说中落下七个钢弹就会去往另一个世界';
  document.getElementById('veil').before(caption, legend);
  const snowfall = createWinterFlakes({ reducedMotion });
  const fox = createFoxModel(winterGround);
  const tracks = createWinterPawprints(scene, renderer, winterGround);
  tracks.attachSurface(world.field);
  const accents = createWinterAccents(scene, { ground: winterGround, fox: fox.root,
    mapleOrigin: hero.origin, mapleCrown: hero.crown, isOnGround: isOnWinterGround, reducedMotion });
  scene.add(fox.root, snowfall.mesh);
  const obstacles = [...hero.obstacles, ...world.barriers];
  const groundProbe = new T.Vector3();
  const bodyProbe = new T.Vector3();
  const inverseStoat = new T.Matrix4();
  const press = createFoxButtonPress({ fox, player, ground: winterGround, canStand });
  let buttonReady = false, eggsReleased = 0, mechanismTime = 0;
  let firstImpact = -Infinity, lastImpact = Infinity;
  const portalX = 20.4, portalZ = .4;
  const portal = cupJourney.isFinalAt('blue', 'snow')
    ? createBranchPortal(scene, context, { x:portalX, y:winterGround(portalX, portalZ), z:portalZ, yaw:Math.PI / 2 })
    : null;
  const props = createWinterStoatProps(scene, {
    stoat, ground: winterGround, isOnGround: isOnWinterGround, surface: world.field,
    constrain, obstacles, reducedMotion,
    onLand(index) {
      if (index === 0) firstImpact = mechanismTime;
      if (index === EGG_COUNT - 1) lastImpact = mechanismTime;
    },
  });
  props.ready.then(() => { buttonReady = true; }, error => console.error(error));
  const buttonTarget = {
    label: '摁按钮',
    anchor: props.contact,
    focus: props.contact,
    blockers: [stoat],
    wideTouchFocus: context.handheld,
    available: () => buttonReady && eggsReleased < EGG_COUNT &&
      player.position.distanceToSquared(props.contact) <= 1 && press.canReach(props.contact),
    activate() {
      if (press.start(props.contact)) player.clearInput();
    },
  };
  const introSeconds = reducedMotion ? 2.4 : 8.7;
  let elapsed = 0;
  const wideEye = new T.Vector3(-10.4, 5.3, 13.8);
  const wideTarget = new T.Vector3(-3.5, .15, -11.5);
  const handoffEye = new T.Vector3(), handoffAim = new T.Vector3(), aim = new T.Vector3();
  const up = new T.Vector3(0, 1, 0);

  function constrain(position, previous) {
    position.z = T.MathUtils.clamp(position.z, winterTrailEnd(position.x) + .72, 15);
    for (const { x, z, radius } of obstacles) {
      const dx = position.x - x, dz = position.z - z, distance = Math.hypot(dx, dz);
      const clearance = radius + .24;
      if (distance >= clearance) continue;
      position.x = x + clearance * (distance < 1e-5 ? 1 : dx / distance);
      position.z = z + clearance * (distance < 1e-5 ? 0 : dz / distance);
    }
    position.x = T.MathUtils.clamp(position.x, cliffEdge(position.z) + .55, 24);
    position.z = Math.max(position.z, winterTrailEnd(position.x) + .72);
    if (previous) portal?.constrain(position, previous);
  }

  function canStand(position, heading) {
    constrain(groundProbe.copy(position));
    if (groundProbe.distanceToSquared(position) > 1e-6) return false;
    if (heading === undefined) return true;
    for (const distance of [-.25, 0, .22]) {
      bodyProbe.set(position.x - distance * Math.sin(heading), position.y,
        position.z - distance * Math.cos(heading)).applyMatrix4(inverseStoat);
      if (Math.abs(bodyProbe.x) < .48 && Math.abs(bodyProbe.z) < .33) return false;
    }
    return true;
  }

  function updateMechanism(delta, active, realStep = delta) {
    if (!active) return;
    mechanismTime += lastImpact !== Infinity && !portal ? realStep : delta;
    props.update(delta);
    if (press.active) {
      const { depression, pressed } = press.update(delta, props.contact);
      props.setDepression(depression);
      if (pressed && props.drop(eggsReleased)) eggsReleased++;
    }

    const cue = mechanismTime - firstImpact;
    const opacity = Math.max(0, Math.min(cue, 1, 5 - cue));
    legend.classList.toggle('is-visible', opacity > 0);
    const captionOpacity = String(opacity);
    if (legend.style.opacity !== captionOpacity) legend.style.opacity = captionOpacity;

    const sinceFinalImpact = mechanismTime - lastImpact;
    if (sinceFinalImpact < 1) return;
    if (portal) {
      portal.update(delta, active);
      return;
    }
    const fade = T.MathUtils.smoothstep(sinceFinalImpact, 1, 3);
    hud.setBlackout(fade, 0);
    if (fade === 1) goTo(SEVEN_EGG_DESTINATION);
  }

  function cinematic() {
    const progress = T.MathUtils.smootherstep(elapsed, 0, introSeconds);
    const camera = player.camera;
    camera.getWorldDirection(handoffAim).multiplyScalar(14).add(camera.position);
    handoffEye.copy(camera.position);
    camera.position.lerpVectors(wideEye, handoffEye, progress);
    camera.lookAt(aim.lerpVectors(wideTarget, handoffAim, progress));
    // Include the uphill statue early in the shot, then return to the follow-camera heading.
    const halfWidth = Math.atan(Math.tan(T.MathUtils.degToRad(camera.fov * .5)) * camera.aspect);
    const heading = Math.atan2(aim.x - camera.position.x, camera.position.z - aim.z);
    const perchHeading = Math.atan2(stoat.position.x - camera.position.x, camera.position.z - stoat.position.z);
    const reveal = 1 - T.MathUtils.smootherstep(elapsed, introSeconds * .31, introSeconds * .87);
    camera.rotateOnWorldAxis(up, -Math.max(0, perchHeading - heading - halfWidth * .76) * reveal);
    camera.updateMatrixWorld();
  }

  const prepareRender = createRenderGate({
    hud,
    scene,
    renderer,
    camera: player.camera,
    models: [
      { label: '狐狸', load: fox.load },
      { label: '红枫树', load: hero.load },
      { label: '雪貂机关', load: props.load },
      ...world.loads,
    ],
  });

  return {
    scene, look: world.look, interactions: portal ? [buttonTarget, portal.interaction] : [buttonTarget],
    prepareRender,
    enter() {
      player.place({ actor: fox.root, ground: winterGround, groundFollow: .26,
        x: 1.03, z: 3.7, heading: -.04, yaw: -.055, pitch: .135, height: .67,
        distance: 3.60, side: -.96, lead: .57, walkSpeed: FOX_WALK_SPEED,
        sprintMultiplier: 1, curvedSteering: true });
      world.update(0, player.position);
      stoat.updateMatrixWorld(true);
      inverseStoat.copy(stoat.matrixWorld).invert();
    },
    canMove: () => elapsed >= introSeconds && !press.active &&
      (lastImpact === Infinity || portal && mechanismTime - lastImpact >= 1),
    constrain,
    update(delta, active, frameSeconds = delta) {
      const realStep = Math.min(Math.max(frameSeconds, delta), 0.5);
      const nearStoat = active && player.position.distanceToSquared(stoat.position) <= 2 ** 2;
      const atButton = buttonReady && player.position.distanceToSquared(props.contact) <= 1;
      caption.classList.toggle('is-visible', nearStoat && !atButton && !press.active &&
        eggsReleased < EGG_COUNT && mechanismTime - firstImpact >= 5);
      world.update(delta, player.position);
      hero.update(delta);
      snowfall.update(delta);
      if (elapsed < introSeconds) {
        if (active && hero.load.ready && fox.load.ready) elapsed = Math.min(introSeconds, elapsed + delta);
        cinematic();
      }
      if (active) press.prepare(delta);
      fox.update({ delta: Math.min(delta, .05), speed: press.active ? press.speed : player.speed,
        onPawContact: player.speed > .1 ? tracks.stamp : undefined });
      updateMechanism(delta, active, realStep);
      tracks.update(delta);
      accents.update(delta, player.speed);
    },
    dispose() {
      fox.load.cancel?.();
      hero.cancel?.();
      hud?.setSceneLoading(null);
      caption.remove();
      legend.remove();
      portal?.dispose();
      props.dispose();
      tracks.dispose();
      world.dispose();
      disposeScene(scene);
    },
  };
}
