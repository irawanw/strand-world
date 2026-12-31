/* seamCheck.test.ts - the P2.0b1 ring-crease property, measured the way the
 * renderer measures it: two real chunks from terrainJob (so the real half-float
 * normal encoding), placed as the CDLOD would place them, and the worst angle
 * between the normals each side's fragment shader would produce along their
 * shared edge. `blend` is what terrainSystem sends for those nodes: +1 on an
 * edge facing a one-level-coarser neighbour (that rim shades with the zw,
 * parent-step channel), -1 on every other edge (keep the own channel - the
 * morph ramp is per node, so any edge left on it disagrees with the neighbour
 * across the border). With both edges pinned the two sides must agree to well
 * under a degree whatever the morph ramp says. Under R2 the rings share one
 * field and three fixed cut channels, so both sides answer the same numbers at a
 * shared point; the residual with the blend forced off is then the lattice
 * difference alone (single digits of degrees; see the first test), which is
 * exactly why rawSeamDeg is reported beside maxSeamDeg. The negative control
 * injects a ring that disagrees about the ground itself, which no blend can hide. */
import { describe, expect, it } from 'vitest';
import { HeightV1 } from '../../world/height/height';
import type { HeightCut } from '../../world/height/cuts';
import { computeChunk } from '../../workers/terrainJob';
import { LOD_V1 } from '../../config/terrain';
import { GRID } from './quadtree';
import { blendWeight, seamStats, type SeamNode } from './seamCheck';

const N = 65;
const H = new HeightV1(7);
const LAST = GRID - 1;
/** What the renderer sends when only the two nodes under test are drawn: every
 * edge faces nothing (or a finer child), so it is pinned to its own channel. */
const PINNED: [number, number, number, number] = [-1, -1, -1, -1];

/** A resident chunk as terrainSystem would hand it to seamStats. `cam` is the
 * camera position the morph ramp is keyed on (terrain.frag.glsl). */
function node(
  level: number,
  ix: number,
  iz: number,
  blend: [number, number, number, number],
  cam: readonly [number, number],
  h: HeightV1 = H
): SeamNode {
  const size = LOD_V1.worldSizeM / 2 ** level;
  const step = size / (N - 1);
  // The bake is camera-free (TERRAIN_GUIDE R2): the same two nodes answer the same
  // three cut channels wherever the camera is, so a shared border can only agree
  // if the bake itself agrees - which is what this metric is for.
  const res = computeChunk(
    {
      seed: 7,
      key: `${level}/${ix}/${iz}`,
      level,
      rect: { x0: ix * size, z0: iz * size, step, n: N }
    },
    h
  )!;
  return {
    key: `${level}/${ix}/${iz}`,
    level,
    x0: ix * size,
    z0: iz * size,
    step,
    normal: res.normals[0]!, // the full cut: the strictest of the three borders
    blend,
    split: LOD_V1.k * size,
    camX: cam[0],
    camZ: cam[1]
  };
}

/** A height source that disagrees with the shared field by `tiltM` metres per
 * metre east, in EVERY cut, i.e. a ring that sampled a different surface. The
 * bake reads `sampleCuts`/`cutsAt` (workers/terrainJob.ts), so those are the
 * overrides that actually reach the texture - overriding `heightAt` alone would
 * leave the negative control silently passing. */
class Tilted extends HeightV1 {
  constructor(private readonly tiltM: number) {
    super(7);
  }
  override heightAt(x: number, z: number, cut?: HeightCut): number {
    return super.heightAt(x, z, cut) + this.tiltM * x;
  }
  override cutsAt(x: number, z: number, out: Float32Array, o = 0): void {
    super.cutsAt(x, z, out, o);
    const d = this.tiltM * x;
    for (let c = 0; c < 3; c++) out[o + c] = (out[o + c] ?? 0) + d;
  }
  override sampleCuts(
    x0: number,
    z0: number,
    step: number,
    n: number,
    out: Float32Array
  ): void {
    super.sampleCuts(x0, z0, step, n, out);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const d = this.tiltM * (x0 + i * step);
        const k = (j * n + i) * 3;
        for (let c = 0; c < 3; c++) out[k + c] = (out[k + c] ?? 0) + d;
      }
    }
  }
}

describe('seamStats', () => {
  it('a fine node and the coarser ring beside it shade alike along the seam', () => {
    // the east edge of the fine node faces the coarse one (+1: shade with zw);
    // the camera sits on the seam so neither node is morphed
    const cam = [1024, -384] as const;
    const fine = node(6, 3, -2, [-1, 1, -1, -1], cam);
    const coarse = node(5, 2, -1, PINNED, cam);
    const s = seamStats([fine, coarse]);
    expect(s.edges).toBe(1);
    expect(s.worst?.aLevel).toBe(6);
    expect(s.maxSeamDeg).toBeLessThan(1); // the rim blend makes it near-exact
    // PT1b: the rings draw DIFFERENT band-limits of the one field, so with the
    // blend off this seam really is a crease - 8.4 deg measured here between a
    // level-6 node (4 m step, 6 passes) and a level-5 one (8 m, 5 passes) on the
    // seed-7 ridge. The bar is that it stays a band-limit difference, not a
    // lattice bug (tens of degrees), and that the rim blend removes it.
    expect(s.rawSeamDeg).toBeGreaterThan(s.maxSeamDeg);
    expect(s.rawSeamDeg).toBeLessThan(20);
  });

  it('the blend holds with the fine node fully morphed and the coarse one not', () => {
    // the reachable ring-boundary case: 250 m west of the border the level-6
    // node is at morph 1 (its geometry has snapped to the coarse lattice) while
    // the level-5 node is only ~0.6 into its own ramp. Per-node shading weights
    // disagreed across the border by ~12 deg; pinned rims do not.
    const cam = [646, -384] as const;
    const fine = node(6, 3, -2, [-1, 1, -1, -1], cam);
    const coarse = node(5, 2, -1, PINNED, cam);
    expect(seamStats([fine, coarse]).maxSeamDeg).toBeLessThan(1);
  });

  it('two nodes of the same level share the rim values exactly', () => {
    // pins the CENTRAL-difference rim: a clamped rim made same-level neighbours
    // differ one-sided at half the baseline, in opposite directions
    const cam = [896, -384] as const;
    const a = node(6, 3, -2, PINNED, cam);
    const b = node(6, 4, -2, PINNED, cam);
    const s = seamStats([a, b]);
    expect(s.edges).toBe(1);
    expect(s.maxSeamDeg).toBeLessThan(0.05);
    expect(s.rawSeamDeg).toBeLessThan(0.05);
  });

  it('neighbours far apart on the morph ramp still agree along their border', () => {
    // the P2.0b1 regression: keying the shading weight on the per-node morph
    // factor put one tile at weight 0 and its neighbour near 1, so one side
    // blended to zw and the other did not - a line along every border inside
    // the band. Level-5 nodes 4500 m from the camera are both fully morphed
    // (split 819 m), so an unpinned rim would show it; pinned rims give both
    // sides the same value at the border while the interior still morphs.
    const cam = [7168, -8596] as const;
    const a = node(5, 7, -6, PINNED, cam);
    const b = node(5, 7, -5, PINNED, cam);
    expect(blendWeight(a, 32, LAST)).toBe(0); // a's south border: pinned to own
    expect(blendWeight(b, 32, 0)).toBe(0); // b's north border: the same line
    expect(blendWeight(a, 32, 24)).toBeGreaterThan(0.9); // interior still morphs
    expect(seamStats([a, b]).maxSeamDeg).toBeLessThan(0.05);
  });

  it('a corner texel where its two edges disagree falls back to the ramp', () => {
    // A corner lies on two edges and can only serve one. Here the west and
    // north edges are pinned (-1) and the south edge blends (+1): the SW corner
    // is pinned by both of its edges, the SE corner gets -1 and +1, which cancel
    // to 0 and shade with the morph ramp. That is the accepted cost - one texel
    // per four-way junction - and seamStats skips corner samples so it does not
    // mask the property that matters, agreement along an edge interior.
    const cam = [7168, -8596] as const;
    const b = node(5, 7, -5, [-1, -1, -1, 1], cam);
    expect(blendWeight(b, 0, 0)).toBe(0); // SW corner: both edges pinned
    expect(blendWeight(b, 32, 0)).toBe(0); // north edge interior: pinned
    expect(blendWeight(b, 32, LAST)).toBe(1); // south edge interior: full zw
    expect(blendWeight(b, LAST, LAST)).toBe(1); // SE corner: -1 + 1 cancels, ramp
  });

  it('a ring that disagrees about the ground still shows the crease', () => {
    // guards the metric. The field is shared by every ring now, so a level
    // difference can no longer come from the height function: inject one (a
    // neighbour that sampled a different surface) and require the metric to see
    // it through the rim blend, which is what it exists to catch.
    const cam = [1024, -384] as const;
    const fine = node(6, 3, -2, [-1, 1, -1, -1], cam);
    const coarse = node(5, 2, -1, PINNED, cam, new Tilted(0.06));
    expect(seamStats([fine, coarse]).maxSeamDeg).toBeGreaterThan(2);
  });
});
