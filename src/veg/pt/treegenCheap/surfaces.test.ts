/* surfaces.test.ts - the treegenCheap knob actually changes resolutions.
 * Inputs: the copied MIT surfaces.js factory with a counting fake batch.
 * Outputs: asserted vertex/triangle counts for tube/bead/blade at levels 0/1/2.
 * Invariants: level 0 equals the original package numbers (14 verts / 12 tris
 * per 6-sided tube, 40/56 per 7x4 bead, 45/64 per 8x4 blade); a cheap level
 * only ever REMOVES resolution (never adds), and setCheap(0) restores exactly.
 * How to change safely: if the copied file's loop structure changes, update the
 * expected numbers here together with it. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { setCheap, surfaces } from './surfaces.js';

interface Counts { verts: number; tris: number }
function counting(): { batch: unknown; counts: Counts } {
  const counts: Counts = { verts: 0, tris: 0 };
  const batch = {
    count: 0,
    vertex(): void { counts.verts++; batch.count++; },
    quad(): void { counts.tris += 2; }
  };
  return { batch, counts };
}
const P = { height: 1, species: 'Lupine' };
const dir = (): THREE.Vector3 => new THREE.Vector3(0, 1, 0);
const col = (): THREE.Color => new THREE.Color(0.5, 0.5, 0.5);

describe('treegenCheap surfaces knob', () => {
  it('tube: full ring at level 0, half (min 3) at cheap', () => {
    const l0 = counting(); surfaces(l0.batch, P).tube(dir(), dir(), 1, 1, col());
    expect(l0.counts).toEqual({ verts: 14, tris: 12 });
    setCheap(1);
    const l1 = counting(); surfaces(l1.batch, P).tube(dir(), dir(), 1, 1, col());
    expect(l1.counts).toEqual({ verts: 8, tris: 6 });
    setCheap(0);
  });

  it('bead: 7x4 -> 4x2 -> 3x1', () => {
    const l0 = counting(); surfaces(l0.batch, P).bead(dir(), dir(), 1, 1, col());
    expect(l0.counts).toEqual({ verts: 40, tris: 56 });
    setCheap(1);
    const l1 = counting(); surfaces(l1.batch, P).bead(dir(), dir(), 1, 1, col());
    expect(l1.counts).toEqual({ verts: 15, tris: 16 });
    setCheap(2);
    const l2 = counting(); surfaces(l2.batch, P).bead(dir(), dir(), 1, 1, col());
    expect(l2.counts).toEqual({ verts: 8, tris: 6 });
    setCheap(0);
  });

  it('blade: 8x4 rows/cols shrink but the grid stays closed', () => {
    const run = (): Counts => {
      const k = counting();
      surfaces(k.batch, P).blade(dir(), dir(), dir(), 1, 1, 0, 0, col());
      return k.counts;
    };
    expect(run()).toEqual({ verts: 45, tris: 64 });
    setCheap(1);
    expect(run()).toEqual({ verts: 15, tris: 16 });
    setCheap(2);
    expect(run()).toEqual({ verts: 6, tris: 4 });
    setCheap(0);
    expect(run()).toEqual({ verts: 45, tris: 64 });
  });
});
