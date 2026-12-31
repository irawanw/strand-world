/* bakeTextures.ts - the two lines of plumbing every baked map set needs, in one place (OAK2-SC2b).
 * Purpose: L4's tiled bark bake and SC2b's per-tree atlas bake both (a) ask a worker for four RGBA8
 *   buffers and (b) wrap them in the DataTextures the hero tree program fetches. Duplicated, those
 *   six lines drifted apart; they live here now.
 * Inputs: a worker FACTORY (the caller keeps the `new URL('./x.worker.ts', import.meta.url)` literal -
 *   that is what vite bundles), the message type, the payload, and the wrapping mode.
 * Outputs: a promise of the decoded reply, or four ready textures.
 * Invariants: the reply envelope is workerHost's `{ id, ok, payload }`; a failure REJECTS rather than
 *   handing back a grey trunk. No three.js beyond the DataTexture this builds.
 * How to change safely: keep the worker URL in the caller, or vite stops emitting the worker. */
import * as THREE from 'three';

/** Ask one worker for one bake and wait. One message, terminated on the way out either way. */
export function askBake<T>(make: () => Worker, type: string, payload: unknown, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = make();
    worker.onmessage = (ev: MessageEvent): void => {
      const env = ev.data as { ok: boolean; message?: string; payload: T };
      worker.terminate();
      if (env.ok) resolve(env.payload);
      else reject(new Error(`${what} failed: ${env.message ?? 'unknown'}`));
    };
    worker.onerror = (ev: ErrorEvent): void => {
      worker.terminate();
      reject(new Error(`${what} worker died: ${ev.message}`));
    };
    worker.postMessage({ id: 1, type, payload });
  });
}

/** One RGBA8 bake as a texture. `wrap` is the whole difference between the two bakers: L4 tiles a
 * repeating map, the SC atlas clamps, because a rectangle of an atlas is not a tile. */
export function bakeMap(buf: ArrayBuffer, w: number, h: number, srgb: boolean, aniso: number, wrap: THREE.Wrapping): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(buf), w, h, THREE.RGBAFormat);
  t.wrapS = wrap;
  t.wrapT = wrap;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
