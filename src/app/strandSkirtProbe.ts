/* strandSkirtProbe.ts - one call that answers "is the rock skirt wired, end to
 * end, in the RUNNING page" (R2d, planner 02:35).
 *
 * Purpose: three rounds of static reading produced three retracted root causes,
 * so this stops guessing and reads the five facts the ring depends on out of the
 * live app: the window uniform, the gains, the mask's own bytes, whether the
 * materials actually hold THE SAME uniform object as `U` (a copy would be frozen
 * at its boot value forever), and where three streamed rocks actually sit
 * relative to the ground - which is the sink, measured rather than argued.
 *
 * Inputs: the `App`. Outputs: a flat JSON object, numbers rounded, no textures.
 * Invariants: read-only; it never touches a material, a buffer or the camera.
 * How to change safely: keep it a report, not a fix - every field must be
 * something the bench can print and diff. */
import * as THREE from 'three';
import { habitatLabComposition, habitatLabOn, habitatLabPlotName } from '../config/habitatLab';
import { habitatSkirtDebug } from '../render/scatter/habitatRockIndex';
import { U } from '../render/shared/uniforms';
import type { App } from './App';

type Bag = { uniforms?: Record<string, { value: unknown } | undefined> };

const ROUND = 1000;

/** Every material in the scene that carries `uSkirtMask`, and whether the object
 * it holds is the shared one. `same: false` means the program was handed a copy
 * and can never see a later write. */
function binders(app: App): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  app.scene.traverse((o) => {
    const raw = (o as THREE.Mesh).material;
    if (!raw) return;
    for (const mat of Array.isArray(raw) ? raw : [raw]) {
      const bag = (mat as unknown as Bag).uniforms?.uSkirtMask;
      if (!bag) continue;
      const tex = bag.value as { isTexture?: boolean; image?: { width?: number } } | null;
      out.push({
        mesh: o.name || mat.name || o.type,
        sameObject: bag === U.uSkirtMask,
        isTexture: tex?.isTexture === true,
        texelW: tex?.image?.width ?? 0
      });
    }
  });
  return out;
}

/** The three streamed rock instances nearest the camera: where the mesh actually
 * puts them (`y`) against the CPU ground they are planted on, plus the packed
 * height the vertex shader stands them on - the sink lives in that number. */
function nearRocks(app: App): Record<string, unknown>[] {
  const camX = app.camera.position.x;
  const camZ = app.camera.position.z;
  const seen: { x: number; z: number; y: number; h: number; s: number; mesh: string }[] = [];
  const m4 = new THREE.Matrix4();
  app.scene.traverse((o) => {
    const im = o as THREE.InstancedMesh;
    if (!im.isInstancedMesh || im.count <= 0) return;
    const attrs = im.geometry.attributes as Record<string, THREE.BufferAttribute>;
    const hKey = Object.keys(attrs).find((k) => k.toLowerCase().includes('height'));
    const sKey = Object.keys(attrs).find((k) => k.toLowerCase().includes('scale'));
    if (!hKey) return;
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, m4);
      const x = m4.elements[12] ?? 0;
      const z = m4.elements[14] ?? 0;
      if (Math.abs(x - camX) > 40 || Math.abs(z - camZ) > 40) continue;
      seen.push({
        x,
        z,
        y: m4.elements[13] ?? 0,
        h: attrs[hKey]!.getY(i),
        s: sKey ? attrs[sKey]!.getY(i) : 0,
        mesh: im.name
      });
    }
  });
  seen.sort((a, b) => Math.hypot(a.x - camX, a.z - camZ) - Math.hypot(b.x - camX, b.z - camZ));
  return seen.slice(0, 3).map((r) => {
    const ground = app.ground.heightAt(r.x, r.z);
    return {
      mesh: r.mesh,
      x: Math.round(r.x * ROUND) / ROUND,
      z: Math.round(r.z * ROUND) / ROUND,
      y: Math.round(r.y * ROUND) / ROUND,
      groundY: Math.round(ground * ROUND) / ROUND,
      yMinusGround: Math.round((r.y - ground) * ROUND) / ROUND,
      heightAttr: Math.round(r.h * ROUND) / ROUND,
      scale: Math.round(r.s * ROUND) / ROUND
    };
  });
}

export function skirtProbe(app: App): Record<string, unknown> {
  const win = U.uSkirtWin.value as THREE.Vector3;
  const mask = habitatSkirtDebug();
  const comp = habitatLabComposition();
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  return {
    labOn: habitatLabOn(),
    plot: habitatLabPlotName(),
    hasComposition: comp !== null,
    rockSkirtSlot: comp?.rockSkirt.rockSlot ?? null,
    uSkirtWin: [r2(win.x), r2(win.y), r2(win.z)],
    /* the uniform is the window's MIN corner and its width, not its centre */
    camInWindow:
      app.camera.position.x >= win.x &&
      app.camera.position.x <= win.x + win.z &&
      app.camera.position.z >= win.y &&
      app.camera.position.z <= win.y + win.z,
    uSkirtRaise: r2(U.uSkirtRaise.value),
    uSkirtSoil: r2(U.uSkirtSoil.value),
    uSkirtDirt: r2(U.uSkirtDirt.value),
    uSkirtLean: r2(U.uSkirtLean.value),
    uSkirtTuck: r2(U.uSkirtTuck.value),
    mask,
    boundToSharedMask: binders(app),
    rocks: nearRocks(app)
  };
}
