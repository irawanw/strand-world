/* grove.ts - the trees a famous view is framed by, each where the photo has it.
 * Purpose: a place may name single trees round its terrace; no random tree or rock stands in front of them.
 * Inputs: the place's row (config/placeScenes.ts), where the place lies in the frame. Outputs: openGrove (page), groveNow
 *   (the trees as plain data for the forest's workers), plantGrove (worker).
 * Invariants: without a row nothing changes. Their size is their real height, their yaw stays in 0..2 pi: the forest thins by it.
 * How to change safely: positions and heights live in the row. */
import { PLACE_SCENES } from '../config/placeScenes';
import { SCATTER_V1 } from '../config/scatter';

export interface Grove { readonly x: number; readonly z: number; readonly clearM: number;
  readonly trees: readonly { readonly species: string; readonly x: number; readonly z: number; readonly tallM: number }[] }
let now: Grove | null = null;
export const groveNow = (): Grove | null => now;

export function openGrove(place: string | undefined, at: { x: number; z: number }): void {
  const p = PLACE_SCENES[place ?? ''], d = p?.deck, g = p?.grove;
  SCATTER_V1.rock.clear = d && g ? { x: at.x + d.x, z: at.z + d.z, r: g.clearM } : null;
  if (!d || !g) { now = null; return; }
  const x = at.x + d.x, z = at.z + d.z;
  now = { x, z, clearM: g.clearM, trees: g.trees.map(([species, rightDeg, m, tallM]) => {
    const yaw = d.yaw - (rightDeg * Math.PI) / 180;
    return { species, x: x - Math.sin(yaw) * m, z: z - Math.cos(yaw) * m, tallM };
  }) };
}

const GAP_M = 2.5;
/** Site records [x, y, z, yaw, size, species] of one square with the grove's trees in place of the random ones around them. */
export function plantGrove(records: Float32Array, g: Grove | null, inside: (x: number, z: number) => boolean,
  trees: readonly { readonly species: string; readonly heightM: number }[], heightAt: (x: number, z: number) => number): Float32Array {
  if (!g) return records;
  const out: number[] = [];
  for (let i = 0; i < records.length; i += 6) {
    const x = records[i]!, z = records[i + 2]!;
    if (Math.hypot(x - g.x, z - g.z) < g.clearM || g.trees.some((t) => Math.hypot(x - t.x, z - t.z) < GAP_M)) continue;
    for (let k = 0; k < 6; k++) out.push(records[i + k]!);
  }
  g.trees.forEach((t, i) => {
    const k = trees.findIndex((s) => s.species === t.species);
    if (k >= 0 && inside(t.x, t.z)) out.push(t.x, heightAt(t.x, t.z), t.z, (i * 2.4) % 6.28, t.tallM / trees[k]!.heightM, k);
  });
  return Float32Array.from(out);
}
