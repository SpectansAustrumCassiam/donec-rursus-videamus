import * as T from 'three';
import { disposeScene } from '../act-manager.js';
import { createRenderGate } from '../art/source-gltf.js';
import { buildIsland } from '../art/island-world.js';
import { addIslandRocks } from '../art/island-rocks.js';
import { createIslandWalkingSurface } from '../art/island-walking-surface.js';
import { createFoxModel, FOX_WALK_SPEED } from '../art/fox-model.js';
import { createRain } from '../art/rain-system/rain.js';
import { createIslandLetter } from '../art/island-letter.js';
import { createIslandFinale } from '../art/island-finale.js';

const arrivalZ = 6;
const skyFragment = /* glsl */ `
  varying vec3 vDir;
  uniform sampler2D noiseMap;
  uniform float time, lightning;
  float cloud(vec2 p) {
    return .54 * texture2D(noiseMap,p).r + .25 * texture2D(noiseMap,p*2.13+.42).g
         + .14 * texture2D(noiseMap,p*4.29-.18).r + .07 * texture2D(noiseMap,p*8.91).g;
  }
  void main() {
    vec3 ray = normalize(vDir);
    float height = max(ray.y,0.0);
    vec2 p = ray.xz/(height+.25) * vec2(.61,.35) + vec2(-time*.033,time*.012);
    vec2 folded = p + .24 * vec2(cloud(p*.72), cloud(p*.65+2.3));
    float cover = cloud(folded);
    float outline = max(0., cover-cloud(folded+vec2(.042,.033)));
    float ceiling = smoothstep(.39,.65,cover);
    vec3 exposed = mix(vec3(.135,.170,.207),vec3(.051,.073,.102),smoothstep(.015,.80,height));
    vec3 banks = mix(vec3(.028,.040,.055), vec3(.095,.123,.159), smoothstep(.015,.088,outline));
    vec3 color = mix(exposed,banks,ceiling*smoothstep(.008,.14,height));
    color += vec3(.25,.30,.40)*lightning*(.26+.44*ceiling);
    gl_FragColor = vec4(color,1.0);
  }
`;

function createStormWorld({renderer, noise, reducedMotion, camera}) {
  const scene = new T.Scene();
  scene.name = '暴雨小岛';
  const sceneNoise = noise.clone();
  sceneNoise.needsUpdate = true;
  const world = buildIsland(scene, sceneNoise, reducedMotion);
  const islandRocks = addIslandRocks(scene, world);
  const ground = createIslandWalkingSurface(scene, world);
  const underSky = scene.getObjectByName('落日余晖');
  const uniforms = {time:{value:0},lightning:{value:0},noiseMap:{value:sceneNoise}};
  underSky.material.uniforms = uniforms;
  underSky.material.fragmentShader = skyFragment;
  underSky.material.needsUpdate = true;
  underSky.name = '深厚暴雨云';
  scene.fog = new T.FogExp2('#596675', .022);
  const {uniforms: water} = scene.getObjectByName('岛屿海面').material;
  water.uStorm.value = 1;
  water.uShallowColor.value.set('#334f5c');
  water.uDeepColor.value.set('#121e2d');

  const key = scene.children.find(light=>light.isDirectionalLight);
  const ambient = scene.children.find(light=>light.isHemisphereLight);
  key.color.set('#aabfdd');
  key.intensity = .85;
  ambient.color.set('#9db4cc');
  ambient.groundColor.set('#5f6470');
  ambient.intensity = 1.48;
  const mobile = renderer.domElement.clientWidth < 700 || matchMedia('(pointer: coarse)').matches;
  const rain = createRain({camera, maxCount: mobile ? 4200 : 7400,
    sharedUniforms:{uTime:uniforms.time,uWind:{value:new T.Vector3(4.8,0,2.0)},uLightning:uniforms.lightning}});
  rain.setDensity(reducedMotion ? .66 : 1);
  rain.uniforms.uVolume.value.set(29,19,32);
  rain.uniforms.uSpeed.value = reducedMotion ? 17 : 24;
  rain.uniforms.uLength.value = reducedMotion ? .62 : 1.16;
  rain.uniforms.uWidth.value = .019;
  rain.uniforms.uOpacity.value = .53;
  rain.mesh.name = '暴雨雨丝';
  rain.mesh.renderOrder = 11;
  rain.mesh.onBeforeRender = (_renderer, _scene, eye) => eye.getWorldPosition(rain.uniforms.uCameraPos.value);
  scene.add(rain.mesh);

  const bolt = new T.LineSegments(new T.BufferGeometry().setFromPoints([
    [18,39,-102],[15,28,-102],[15,28,-102],[22,25,-101],[22,25,-101],[12,13,-99],
    [12,13,-99],[15,9,-99],[15,9,-99],[7,1,-99],[15,28,-102],[8,21,-101],[8,21,-101],[5,18,-101],
    [22,25,-101],[28,12,-101],[28,12,-101],[27,8,-101],
  ].map(p=>new T.Vector3(...p))), new T.LineBasicMaterial({color:'#d5eaff',transparent:true,depthWrite:false}));
  bolt.name = '远处雷电';
  bolt.visible = false;
  scene.add(bolt);
  return {
    scene,ground,world,islandRocks,
    look:{...world.look, rays:0, fogBase:'#6c7886',fogWarm:'#586575',fogDensity:.014,
      layerAmt:[.13,.08,.03],sat:.81,exposure:1.13,lift:'#101419',gain:'#dfe8f3',grain:0},
    update(delta) {
      world.update(delta);
      uniforms.time.value += delta;
      const elapsed = uniforms.time.value;
      const strikeTime = (elapsed + 5.1) % 11.6;
      const lightning = reducedMotion ? 0 : 1 - T.MathUtils.smoothstep(strikeTime, .065, .32);
      uniforms.lightning.value = lightning * .22;
      water.uSunGlow.value = .075 + lightning * .12;
      key.intensity = .85 + lightning * .42;
      bolt.visible = lightning > .03;
      if (bolt.visible) bolt.material.opacity = lightning * .85;
    },
    dispose() { islandRocks.cancel?.(); disposeScene(scene); },
  };
}

export function createStormIsland(context) {
  const { player, hud, renderer, noise, reducedMotion } = context;
  const storm = createStormWorld({renderer,noise,reducedMotion,camera:player.camera});
  const fox = createFoxModel(storm.ground, { finale:true });
  storm.scene.add(fox.root);
  const finale = createIslandFinale(context, fox, storm.ground);
  const letter = createIslandLetter(storm.scene, { ground:storm.ground, player, onClose:finale.start });
  const prepareRender = createRenderGate({
    hud,
    scene: storm.scene,
    renderer,
    camera: player.camera,
    models: [{ label: '狐狸', load: fox.load }, { label: '苔石', load: storm.islandRocks.load }],
  });
  return {
    scene:storm.scene,look:storm.look,interactions:[letter.interaction],prepareRender,
    enter() {
      player.place({actor:fox.root,ground:storm.ground,groundFollow:.1,x:0,z:arrivalZ,heading:0,yaw:0,
        pitch:.2,height:.71,distance:3.05,side:-.32,lead:.48,walkSpeed:FOX_WALK_SPEED,sprintMultiplier:1,curvedSteering:true});
    },
    canMove:()=>!letter.reading && !finale.running,
    onInteract:letter.close,
    constrain(position,previous) {
      storm.world.constrain(position,previous);
    },
    update(delta, active) {
      storm.update(delta);
      if (finale.running) {
        finale.update(delta, active);
        return;
      }
      letter.update();
      fox.update({delta:Math.min(delta,.05),speed:player.speed});
    },
    dispose() {
      fox.load.cancel?.();
      hud?.setSceneLoading(null);
      letter.dispose();
      storm.dispose();
    },
  };
}
