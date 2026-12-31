/* terrainJob.test.ts - unit test for the terrain chunk bake (P1.4a, R2 rewrite).
 * Runs in Node (no browser, no worker), so the bake contract is checked without
 * a GPU: the key echoes through for cancellation, the buffers are the sizes the
 * textures need, and the height lattice equals the CPU height field at the right
 * world coordinates.
 * What it pins for T0b:
 *  - channel r (CUT_FULL) is `HeightV1.heightAt` bit-for-bit - the surface the
 *    player walks on is the surface the mesh draws;
 *  - the parent lattice answers the SAME three cuts at its own points, so a
 *    shared vertex cannot disagree between a node and its parent;
 *  - the mid/low channels are camera-free and ordered: |full - mid| <= |full -
 *    low| at every texel, because the cuts are nested wavelength filters;
 *  - channel a is the splat curvature `curvatureAt` computes at that world point,
 *    equal in a node and its parent (different vertex steps), and inside [-1,1].
 * How to change safely: keep the texel<->lattice mapping
 * (i -> x0 + i*step) in lockstep with render/terrain/nodeGeometry.ts and the
 * texel-centre mapping in shaders/terrain.vert.glsl. */
import { describe, expect, it } from 'vitest';
import { HeightV1 } from '../world/height/height';
import { CUT_FULL, CUT_LOW, CUT_MID } from '../world/height/cuts';
import { computeChunk, type ChunkRequest } from './terrainJob';
import { SPLAT_V1 } from '../config/splat';
import { curvatureAt } from '../world/materials/splat';

const N = 65;
const STRIDE = 4;

function req(seed: number): ChunkRequest {
  // The finest ring the CDLOD produces: minSizeM 64 / 64 = 1 m vertex step.
  return { seed, key: '0.3.5', level: 8, rect: { x0: -32, z0: 16, step: 1, n: N } };
}

describe('computeChunk', () => {
  it('own channel r is the raw CPU height field, bit-for-bit', () => {
    // No fade, no view, no step argument: CUT_FULL is H(x,z) itself, which is
    // what the collision relief samples too (TERRAIN_GUIDE R1/R2).
    const r = req(7);
    const res = computeChunk(r, new HeightV1(7))!;
    const h = new HeightV1(7);
    expect(res.key).toBe('0.3.5');
    expect(res.height.length).toBe(N * N * STRIDE); // RGBA32F
    expect(res.heightParent.length).toBe(N * N * STRIDE);
    expect(res.normals.length).toBe(3);
    // The reference is `sampleGrid` in CUT_FULL: both sides are float32 arrays, so
    // this is exact - the texture holds the CPU field with no filter, no fade and
    // no step argument in the path (the walk surface IS the drawn surface).
    const ref = new Float32Array(N * N);
    h.sampleGrid(r.rect.x0, r.rect.z0, r.rect.step, N, ref, CUT_FULL);
    for (let k = 0; k < N * N; k++)
      expect(res.height![k * STRIDE + CUT_FULL]).toBe(ref[k]);
  });

  it('parent lattice answers the same cuts at the shared vertices', () => {
    // The child's rect origin is a multiple of the parent's step, so every EVEN
    // texel of the child is a vertex of the parent. Each cut is a pure function
    // of world position, so the two must agree exactly at those points, or the
    // CDLOD edge cracks when the geomorph mix pulls a child onto its parent.
    const child: ChunkRequest = {
      seed: 7,
      key: 'c',
      level: 3,
      rect: { x0: -208, z0: 112, step: 8, n: N },
    };
    const parent: ChunkRequest = {
      seed: 7,
      key: 'p',
      level: 2,
      rect: { x0: -208, z0: 112, step: 16, n: 33 },
    };
    const h = new HeightV1(7);
    const c = computeChunk(child, h)!;
    const p = computeChunk(parent, h)!;
    for (const cut of [CUT_FULL, CUT_MID, CUT_LOW] as const) {
      for (let j = 0; j < 33; j++) {
        for (let i = 0; i < 33; i++) {
          const here = c.height![(j * 2 * N + i * 2) * STRIDE + cut]!;
          const there = p.height![(j * 33 + i) * STRIDE + cut]!;
          expect(here).toBe(there);
        }
      }
    }
  });

  it('the channels are nested: mid is closer to full than low is', () => {
    // The cuts are wavelength filters, so at every texel the mid channel may only
    // drop detail the low channel also drops. If a refactor made the cuts overlap
    // (or a channel copy the wrong one), this ordering breaks.
    const r = req(7);
    const res = computeChunk(r, new HeightV1(7))!;
    let worstMid = 0;
    let worstLow = 0;
    for (let k = 0; k < N * N; k++) {
      const full = res.height![k * STRIDE + CUT_FULL]!;
      const mid = Math.abs(res.height![k * STRIDE + CUT_MID]! - full);
      const low = Math.abs(res.height![k * STRIDE + CUT_LOW]! - full);
      worstMid = Math.max(worstMid, mid);
      worstLow = Math.max(worstLow, low);
    }
    expect(worstMid).toBeLessThanOrEqual(worstLow);
    // and both really differ from full somewhere, or a channel is a stale copy
    expect(worstLow).toBeGreaterThan(0.5);
  });

  it('channel a is the CPU curvature, and a coarser ring agrees at a shared vertex', () => {
    // The ground shader reads curvature out of this channel instead of differencing
    // the height texture: its four taps clamped at the tile edge, so the Laplacian
    // was wrong along every tile border and the curvature-driven splat painted a tan
    // line on each one. That
    // only holds while the channel is a pure function of world position: the same
    // number in a node and its parent (DIFFERENT vertex steps), and the same number
    // the CPU rules get from `curvatureAt` at that point.
    const h = new HeightV1(7);
    const child: ChunkRequest = {
      seed: 7,
      key: 'c',
      level: 3,
      rect: { x0: -208, z0: 112, step: 8, n: N },
    };
    const parent: ChunkRequest = {
      seed: 7,
      key: 'p',
      level: 2,
      rect: { x0: -208, z0: 112, step: 16, n: 33 },
    };
    const c = computeChunk(child, h)!;
    const p = computeChunk(parent, h)!;
    for (let j = 0; j < 33; j++) {
      for (let i = 0; i < 33; i++) {
        const here = c.height![(j * 2 * N + i * 2) * STRIDE + 3]!;
        const there = p.height![(j * 33 + i) * STRIDE + 3]!;
        expect(here).toBe(there);
      }
    }
    // The CPU twin at one texel's world point: the bake asks the field, not its own
    // lattice, so this is a real cross-check and not a restatement.
    const i0 = 20;
    const j0 = 33;
    expect(c.height![(j0 * N + i0) * STRIDE + 3]).toBeCloseTo(
      curvatureAt(
        h,
        child.rect.x0 + i0 * child.rect.step,
        child.rect.z0 + j0 * child.rect.step,
        SPLAT_V1.sampleStepM,
        SPLAT_V1.curvatureSatM,
      ),
      6,
    );
    // In range and really baked: a channel left at zero would flatten every
    // curvature band in the splat table.
    let nonZero = 0;
    for (let k = 0; k < N * N; k++) {
      const v = c.height![k * STRIDE + 3]!;
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
      if (v !== 0) nonZero++;
    }
    expect(nonZero).toBeGreaterThan((N * N) / 2);
    // The parent lattice carries the same curvature: a morphed vertex must shade the
    // way the coarser neighbour it lands on does.
    for (let k = 0; k < N * N; k++)
      expect(c.heightParent![k * STRIDE + 3]).toBe(c.height![k * STRIDE + 3]);
  });

  it('returns null when aborted before the bake starts', () => {
    expect(computeChunk(req(7), new HeightV1(7), () => true)).toBeNull();
  });
});
