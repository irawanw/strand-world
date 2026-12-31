/* renderSplit.ts - `?split=1` cost diagnostic: draw the frame as five staged
 * passes (other, terrain, veg, grass, sea), each with only its own top-level
 * objects visible and autoClear on the first only, and log any pass over 50 ms
 * as `[split] f<frame> <part> <ms>`. Pixel order differs from the normal frame;
 * this measures COST, not looks. */
import type * as THREE from 'three';

type Part = 'other' | 'terrain' | 'veg' | 'grass' | 'sea';
const ORDER: readonly Part[] = ['other', 'terrain', 'veg', 'grass', 'sea'];

/** Which part a top-level scene object belongs to (by name, or by a uniform
 * only that material has). */
function partOf(o: THREE.Object3D): Part {
  const u = ((o as THREE.Mesh).material as { uniforms?: Record<string, unknown> } | undefined)?.uniforms;
  if (o.name === 'grass') return 'grass';
  if (o.name === 'scatter' || o.name === 'palm' || o.name === 'bush' || o.name === 'tree') return 'veg';
  if (u?.uSkirtH !== undefined) return 'terrain';
  if (u?.uRefractOn !== undefined) return 'sea';
  return 'other';
}

export function renderSplit(
  renderer: { render(s: THREE.Scene, c: THREE.Camera): void; autoClear: boolean },
  scene: THREE.Scene,
  camera: THREE.Camera,
  frame: number
): void {
  const parts: Record<Part, THREE.Object3D[]> = { other: [], terrain: [], veg: [], grass: [], sea: [] };
  for (const o of scene.children) parts[partOf(o)].push(o);
  const saved: Array<[THREE.Object3D, boolean]> = [];
  let first = true;
  for (const name of ORDER) {
    const objs = parts[name];
    if (objs.length === 0) continue;
    const t0 = performance.now();
    for (const o of scene.children) {
      saved.push([o, o.visible]);
      o.visible = false;
    }
    for (const o of objs) o.visible = true;
    renderer.autoClear = first;
    first = false;
    renderer.render(scene, camera);
    const ms = performance.now() - t0;
    if (ms > 50) console.error(`[split] f${frame} ${name} ${ms.toFixed(0)} ms`);
    for (const [o, v] of saved) o.visible = v;
    saved.length = 0;
  }
  renderer.autoClear = true;
}
