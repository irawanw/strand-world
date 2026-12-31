/* wind.ts - the wind system: sample the world wind, publish it to `U`.
 * Purpose: `world/wind.ts` is the field (pure data, Node-tested); this is the
 * one frame tick that copies it into the shared uniform object so the sea,
 * the clouds and the precipitation () all lean the same way, plus
 * the local sample the debug GUI's arrow and `info()` read.
 * Inputs: the camera (the local sample is taken at the eye) and the world seed.
 * Outputs: writes `U.uWindDir` (unit heading), `U.uWindSpeed` (mean m/s) and
 * `U.uGust` (amplitude 0..1) - the shader reconstructs the local gust itself with
 * the twin in shaders/lib/wind.glsl, so a whole sea surface gusts without any CPU
 * work per frame. Also writes `params.wind` (heading, mean, local speed, local
 * gust) for the GUI and the shot report.
 * Ordering: must run after render/light.ts, which owns `U.uTime` (the clock this
 * samples at), and before anything that draws.
 * Invariants: one writer of these three slots; the tuning object is read every
 * frame, so a GUI slider changes the wind on the next frame with no restart; the
 * field is seeded by the world seed, so two `WindV1(seed)` instances agree
 * bit-for-bit (that is how P11 gameplay will read the same wind without a
 * message).
 * How to change safely: if a system needs the wind at an arbitrary point (not the
 * eye), construct its own `new WindV1(seed)` - do not add per-frame CPU loops
 * over many points here, and do not add a second writer for these uniforms. */
import type * as THREE from 'three';
import type { System } from '../app/systems';
import type { Params } from '../app/params';
import { WindV1, type WindSample } from '../world/wind';
import { U } from './shared/uniforms';

export function createWindSystem(camera: THREE.Camera, seed: number, params: Params): System {
  const wind = new WindV1(seed);
  const sample: WindSample = { x: 0, z: 0, speed: 0, gust: 0 };
  const dir = { x: 0, z: 0 };

  return {
    name: 'wind',
    update(): void {
      const t = U.uTime.value;
      wind.baseDir(dir);
      U.uWindDir.value.set(dir.x, dir.z);
      U.uWindSpeed.value = wind.tuning.speedMps;
      U.uGust.value = wind.tuning.gustAmp;
      wind.windAt(camera.position.x, camera.position.z, t, sample);
      params.wind.dirDeg = wind.tuning.dirDeg;
      params.wind.meanMps = wind.tuning.speedMps;
      params.wind.localMps = sample.speed;
      params.wind.gust = sample.gust;
    }
  };
}
