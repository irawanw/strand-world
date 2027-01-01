/* arrivalTsl.ts - what comes after the player has entered the world grows out of the ground instead of popping up.
 * Purpose: the loading screen does not wait for far or late plants and trees (app/boot.ts); they arrive in play.
 * Inputs: worldOpen() once, when the loading screen goes; the object being drawn. Outputs: arrivalTsl() -> 0..1 for its size.
 * Invariants: 1 for everything first seen behind the loading screen. An object that is drawn empty counts from its first
 *   plants, but only for EMPTY_MS: after that it is a distance tier being filled, and those hand over by themselves. Mesh
 *   and far picture of a plant use this same rule.
 * How to change safely: it scales the vertex position about the plant's foot and nothing else. */
import type * as THREE from 'three';
import { uniform } from 'three/tsl';
import type { Node } from 'three/webgpu';

const GROW_MS = 1600, EMPTY_MS = 12_000, GROWN = -Infinity;
let open = false;
export function worldOpen(): void { open = true; }

interface Seen { first: number; start: number | null }
const seen = new WeakMap<object, Seen>();

/** Size 0..1 of what `o` draws at time `now`. */
export function arrivalOf(o: { count?: number; geometry?: { instanceCount?: number } }, now: number): number {
  let s = seen.get(o);
  if (!s) seen.set(o, s = { first: now, start: open ? null : GROWN });
  if (s.start === null) {
    if ((o.count ?? o.geometry?.instanceCount ?? 1) === 0) { if (now - s.first > EMPTY_MS) s.start = GROWN; return 1; }
    s.start = now - s.first > EMPTY_MS ? GROWN : now;
  }
  const t = Math.min(1, (now - s.start) / GROW_MS);
  return t >= 1 ? 1 : Math.max(0.002, 1 - (1 - t) ** 3);
}

export function arrivalTsl(): Node<'float'> {
  const u = uniform(1) as unknown as { onObjectUpdate(cb: (f: { object?: THREE.Object3D | null }) => number): void };
  u.onObjectUpdate((f) => (f.object ? arrivalOf(f.object as never, performance.now()) : 1));
  return u as unknown as Node<'float'>;
}
