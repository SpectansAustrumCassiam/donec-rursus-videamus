import * as T from 'three';
import { createRain } from './rain-system/rain.js';

// RainSystemThreeJS defaults to 12000 visible drops (30000 × .4).
export function createGardenRain(scene, { player, reducedMotion = false }) {
  const sharedUniforms = {
    uTime: { value: 0 },
    uWind: { value: new T.Vector3(.53, 0, .21) },
    uLightning: { value: 0 },
  };
  const rain = createRain({ camera: player.camera, sharedUniforms });
  rain.setDensity(reducedMotion ? .10 : .116);
  rain.uniforms.uVolume.value.set(46, 26, 46);
  rain.uniforms.uOpacity.value = .3;
  rain.uniforms.uSpeed.value = reducedMotion ? 12.6 : 16.5;
  rain.uniforms.uLength.value = reducedMotion ? .42 : .70;
  rain.uniforms.uWidth.value = .012;
  rain.uniforms.uColor.value.set('#b8c8d6');
  rain.mesh.name = '小雨 · RainSystemThreeJS';
  rain.mesh.onBeforeRender = (_renderer, _scene, camera) => {
    camera.getWorldPosition(rain.uniforms.uCameraPos.value);
  };
  scene.add(rain.mesh);
  return {
    mesh: rain.mesh,
    update(delta) {
      sharedUniforms.uTime.value += delta;
      rain.update();
    },
    dispose() {
      rain.mesh.removeFromParent();
      rain.mesh.geometry.dispose();
      rain.material.dispose();
    },
  };
}
