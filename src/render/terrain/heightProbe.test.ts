/* heightProbe.test.ts - P1.6b: the CPU replica of the GPU surface must agree
 * with the height field the player walks on.
 * What it pins: (1) the texel-centre lattice mapping (texel i = lattice point
 * i, the same conversion terrain.vert.glsl does with GRID_N); (2) the
 * interpolation between texels at the finest LOD stays under the 0.2 m shot
 * gate on real terrain; (3) a geomorphed node (morph=1, vertices on the parent
 * lattice) still returns finite heights close to H.
 * How to change safely: if terrain.vert.glsl's sampling changes (mapping,
 * morph attribute, channel mix), this test must fail first - mirror the shader here. */
import { describe, expect, it } from 'vitest';
import { HeightV1 } from '../../world/height/height';
import { GRID } from './quadtree';
import { renderedHeight, type ProbeNode } from './heightProbe';

const height = new HeightV1(7);

/** A node chunk exactly as terrainJob produces it: 65 texels over `size` m,
 * RGBA32F (r,g,b = the three R2 cut channels at the node's own vertex step) plus
 * the parent-lattice buffer the geomorph mix reads. `own`/`parent` fill ALL three
 * cuts, so the distance blend of identical channels is that channel and these
 * tests stay about the lattice mapping rather than about the bands. */
function makeNode(
  originX: number,
  originZ: number,
  size: number,
  morph: number,
  own: (x: number, z: number) => number = (x, z) => height.heightAt(x, z),
  parent: (x: number, z: number) => number = own,
  cam: readonly [number, number] = [originX + size / 2, originZ + size / 2]
): ProbeNode {
  const step = size / (GRID - 1);
  const heights = new Float32Array(GRID * GRID * 4);
  const heightsParent = new Float32Array(GRID * GRID * 4);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const x = originX + i * step;
      const z = originZ + j * step;
      const k = (j * GRID + i) * 4;
      const o = own(x, z);
      const p = parent(x, z);
      heights[k] = o;
      heights[k + 1] = o;
      heights[k + 2] = o;
      heightsParent[k] = p;
      heightsParent[k + 1] = p;
      heightsParent[k + 2] = p;
    }
  }
  return { heights, heightsParent, originX, originZ, size, morph, camX: cam[0], camZ: cam[1] };
}

/** Deterministic in-range sample points (no Math.random: AGENTS determinism). */
function points(n: number): [number, number][] {
  const out: [number, number][] = [];
  let s = 12345;
  for (let k = 0; k < n; k++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const a = (s % 1000) / 1000;
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const b = (s % 1000) / 1000;
    out.push([a, b]);
  }
  return out;
}

describe('heightProbe', () => {
  const ORIGIN: [number, number] = [0, -400]; // the terrain_edge plains spot

  it('reads texel i at lattice point i (texel-centre mapping)', () => {
    const size = 64;
    const node = makeNode(ORIGIN[0], ORIGIN[1], size, 0);
    const step = size / (GRID - 1);
    for (let i = 0; i < GRID; i += 7) {
      for (let j = 0; j < GRID; j += 5) {
        const x = ORIGIN[0] + i * step;
        const z = ORIGIN[1] + j * step;
        const y = renderedHeight([node], 1, x, z);
        expect(y).not.toBeNull();
        expect(y!).toBeCloseTo(height.heightAt(x, z), 4);
      }
    }
  });

  it('stays within the 0.2 m shot gate between texels at the finest LOD', () => {
    const size = 64; // 1 m texels: what the player stands on
    const node = makeNode(ORIGIN[0], ORIGIN[1], size, 0);
    let worst = 0;
    for (const [a, b] of points(400)) {
      const x = ORIGIN[0] + a * size;
      const z = ORIGIN[1] + b * size;
      const y = renderedHeight([node], 1, x, z)!;
      expect(Number.isFinite(y)).toBe(true);
      worst = Math.max(worst, Math.abs(y - height.heightAt(x, z)));
    }
    expect(worst).toBeLessThan(0.2);
  });

  it('keeps a geomorphed node (parent lattice) finite and near H', () => {
    const size = 128; // drawn at morph 1: vertices sit on the 2 m parent lattice
    const node = makeNode(ORIGIN[0], ORIGIN[1], size, 1);
    let worst = 0;
    for (const [a, b] of points(200)) {
      const x = ORIGIN[0] + a * size;
      const z = ORIGIN[1] + b * size;
      const y = renderedHeight([node], 1, x, z)!;
      expect(Number.isFinite(y)).toBe(true);
      worst = Math.max(worst, Math.abs(y - height.heightAt(x, z)));
    }
    // 2 m texels on plains: interpolation error stays small but is not zero
    expect(worst).toBeLessThan(1);
  });

  it('returns null when no node covers the point', () => {
    const node = makeNode(0, 0, 64, 0);
    expect(renderedHeight([node], 1, 100, 0)).toBeNull();
  });
});
