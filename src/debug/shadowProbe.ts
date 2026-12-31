/* shadowProbe.ts - `__STRAND.shadowProbe()`, the CP1.3b split between CPU fit and GPU upload.
 * Purpose: answer ONE question about the sun's shadow - is the light matrix wrong, or is it
 * right and simply not reaching the shader? - by printing the same number three ways, for
 * EVERY cascade: the shared uniform, the CPU projection of the ground point under the screen
 * centre through it, and the object a live terrain material holds. CP1.3 measured a lookup
 * rejected outside every cascade map (bench/2026-11-10_cp13_evidence.json), which is either a
 * bad fit or a bad upload, and the two need different fixes.
 * Inputs: the running App (camera + ground + systems) and the shared uniform object `U`.
 * Outputs: plain JSON only - numbers, booleans, arrays. `uniformDump()` crashes the tab on the
 * 3060 because it walks textures, so nothing here may return an object graph.
 * Invariants: a probe, not a feature: it allocates, it is called once per boot, no system
 * reads it, and it changes no pixel. The ray is the screen-centre ray (the same unproject
 * `seaProbe` uses) marched down until it passes under the height field, so the point is the
 * ground the camera is looking at, not a guess. `which` is the cascade the shader would pick
 * for that point (the same viewZ test against `uShadowSplit`), so an in-range answer from a
 * cascade the shader never samples is not mistaken for a working shadow.
 * How to change safely: keep every field a primitive; never return an object graph - a
 * cascade is described by numbers, one entry per cascade, in cascade order. */
import * as THREE from 'three';
import type { App } from '../app/App';
import { U } from '../render/shared/uniforms';

/** March the screen-centre ray until it drops under the height field. */
function centreGround(app: App): THREE.Vector3 {
  const o = app.camera.position;
  const d = new THREE.Vector3(0, 0, 0.5).unproject(app.camera).sub(o).normalize();
  const p = new THREE.Vector3();
  for (let t = 2; t < 4000; t += 2) {
    p.copy(o).addScaledVector(d, t);
    if (p.y <= app.ground.heightAt(p.x, p.z)) return p;
  }
  return p.set(0, 0, 0);
}

const VPS = [U.uShadowVP0, U.uShadowVP1, U.uShadowVP2];

/** One cascade, three ways: its uniform, the projection through it, the material's copy. */
function probeCascade(world: THREE.Vector3, i: number, mat?: THREE.ShaderMaterial): Record<string, unknown> {
  const u = VPS[i];
  if (!u) return { i, error: 'no uniform' };
  const c = new THREE.Vector4(world.x, world.y, world.z, 1).applyMatrix4(u.value);
  const p = [c.x, c.y, c.z].map((n) => +(n / c.w).toFixed(4));
  const bag = mat?.uniforms[`uShadowVP${i}`];
  return {
    i,
    p,
    w: +c.w.toFixed(4),
    inRange: p.every((n) => n >= 0 && n <= 1),
    uniformIdentityLike: u.value.elements[0] === 1 && u.value.elements[5] === 1 && u.value.elements[12] === 0,
    uniformM: u.value.elements.slice(12, 16).map((n) => +n.toFixed(3)),
    sameObject: !!bag && bag === u,
    materialM: bag ? (bag.value.elements as number[]).slice(12, 16).map((n) => +n.toFixed(3)) : null
  };
}

/** The cascade the shading would sample for this point: the shader's own viewZ test. */
function whichCascade(app: App, world: THREE.Vector3): { viewZ: number; i: number } {
  const viewZ = -world.clone().applyMatrix4(app.camera.matrixWorldInverse).z;
  const s = U.uShadowSplit.value;
  return { viewZ: +viewZ.toFixed(2), i: viewZ < s.x ? 0 : viewZ < s.y ? 1 : 2 };
}

/** Cascade 0..2, each with its own fit, so a broken far cascade cannot hide behind a healthy near one. */
export function shadowProbe(app: App): Record<string, unknown> {
  const world = centreGround(app);
  // Publish it: terrain debug view 62 projects THIS point in the fragment shader, so the CPU
  // number and the GPU colour describe the same world position (RL1 CP1.3c, planner 11:42).
  U.uProbeWorld.value.copy(world);
  const found: THREE.Mesh[] = [];
  app.scene.traverse((n) => {
    if (found.length === 0 && n instanceof THREE.Mesh && (n.material as THREE.Material).name === 'terrain') {
      found.push(n);
    }
  });
  const mat = found[0]?.material as THREE.ShaderMaterial | undefined;
  const fits = app.systems.map((s) => s.shadowFit?.()).find((r) => r !== undefined) ?? [];
  return {
    world: [world.x, world.y, world.z].map((n) => +n.toFixed(2)),
    which: whichCascade(app, world),
    materialFound: !!mat,
    paramsW: U.uShadowParams.value.w,
    split: U.uShadowSplit.value.toArray().map((n) => +n.toFixed(1)),
    cascades: VPS.map((_, i) => probeCascade(world, i, mat)),
    fits
  };
}
