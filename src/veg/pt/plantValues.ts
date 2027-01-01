/* plantValues.ts - one species' wind, light and look, and how the shared plant shader reads them.
 * Purpose: ptMaterials.ts builds one shader per KIND of plant; what differs between species is a value on the material.
 * Inputs: the species' height, leaf tint and leaf maps. Outputs: makePlantValues, plantNodes, plantDrivers, own.
 * Invariants: a material carries its values as userData.plant; the shader graph names no species.
 * How to change safely: a new value needs a field here and a reader in plantNodes. */
import * as THREE from 'three';
import * as T from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { PtMaterials } from './ptMaterials';

/** The drawn material's own texture or value: the graph holds no species, so all of a kind share one shader. */
export const own = (path: string, type: string): Node => T.materialReference(path, type) as unknown as Node;
/** One species' wind, light and look: its materials carry it as userData.plant. */
export function makePlantValues(heightM: number, leafTint: readonly [number, number, number], leafOrm: THREE.Texture) {
  return {
    time: { value: 0 }, strength: { value: 0 }, flutter: { value: 1 }, flutterHz: { value: 0 },
    breeze: new THREE.Vector2(1, 0), height: { value: heightM },
    sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Vector3(1, 1, 1),
    sky: new THREE.Vector3(0.5, 0.5, 0.5), ground: new THREE.Vector3(0.2, 0.2, 0.2),
    leafTint: new THREE.Vector3(...leafTint), leafOrm
  };
}
/** The same values as the shared graph reads them. */
export function plantNodes() {
  const num = (k: string): Node<'float'> => own(`userData.plant.${k}.value`, 'float') as Node<'float'>;
  const v3 = (k: string): Node<'vec3'> => own(`userData.plant.${k}`, 'vec3') as Node<'vec3'>;
  return {
    uTime: num('time'), uStrength: num('strength'), uFlutter: num('flutter'), uFlutterHz: num('flutterHz'), uHeight: num('height'),
    uBreeze: own('userData.plant.breeze', 'vec2') as Node<'vec2'>,
    uSunDir: v3('sunDir'), uSunColor: v3('sunColor'), uSky: v3('sky'), uGround: v3('ground')
  };
}
export function plantDrivers(v: ReturnType<typeof makePlantValues>): Pick<PtMaterials, 'wind' | 'setSun' | 'setAmbient' | 'windU'> {
  return {
    wind: {
      update(seconds: number, strength = 0.5, opts: { direction?: number; speed?: number; flutter?: number; flutterHz?: number } = {}) {
        const { direction = 0, speed = 1, flutter = 1, flutterHz = 0 } = opts;
        const a = (direction * Math.PI) / 180;
        v.time.value = seconds * speed;
        v.strength.value = strength;
        v.breeze.set(Math.cos(a), Math.sin(a));
        v.flutter.value = flutter;
        v.flutterHz.value = flutterHz;
      }
    },
    setSun(dirToSun: THREE.Vector3, color: THREE.Color, intensity: number): void {
      v.sunDir.copy(dirToSun).normalize();
      v.sunColor.set(color.r * intensity, color.g * intensity, color.b * intensity);
    },
    setAmbient(sky: THREE.Color, ground: THREE.Color): void {
      v.sky.set(sky.r, sky.g, sky.b);
      v.ground.set(ground.r, ground.g, ground.b);
    },
    windU: { time: v.time, strength: v.strength, height: v.height }
  };
}
