/* scTubes.test.ts - the SC2 mesh gate: does the skeleton become a sane, hero-compatible tube mesh?
 * Small row (a few thousand nodes) so the whole file runs in well under a second. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OAK_BARK_SC_V1 } from '../../config/oakBark';
import { OAK_SC_TUBES_V1, OAK_SC_V1 } from '../../config/oakSC';
import { buildSCBarkAtlas } from './scBarkAtlas';
import { growOakSC } from './spaceColonize';
import { buildSCTubes } from './scTubes';

const SMALL = { ...OAK_SC_V1, attractors: 1800, maxNodes: 5000, maxSteps: 360 };
const built = buildSCTubes(growOakSC(SMALL), OAK_SC_TUBES_V1, SMALL, new THREE.Color(0.4, 0.3, 0.2));
const geo = built.geo;

describe('scTubes bark mesh', () => {
  it('carries exactly the attribute set the HERO tree program declares', () => {
    for (const name of ['position', 'normal', 'uv', 'aPart', 'aHeight', 'aDepth', 'aRank', 'aLeafC', 'aBark']) {
      expect(geo.getAttribute(name), name).toBeDefined();
    }
    const aBark = geo.getAttribute('aBark') as THREE.BufferAttribute;
    expect(aBark.getX(0)).toBeCloseTo(0.4, 5); // the caller's bark colour, on every vertex
    const aPart = geo.getAttribute('aPart') as THREE.BufferAttribute;
    expect(new Set(Array.from(aPart.array as Float32Array)).size).toBe(1); // 0 = bark, all of it
  });

  it('is a closed mesh: finite verts, in-range indices, no degenerate count', () => {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const idx = geo.getIndex();
    expect(pos.count).toBeGreaterThan(1000);
    expect(Array.from(pos.array as Float32Array).every(Number.isFinite)).toBe(true);
    expect(idx).not.toBeNull();
    expect(idx!.count % 3).toBe(0);
    expect(idx!.count / 3).toBe(built.info.tris);
    let max = 0;
    for (let i = 0; i < idx!.count; i++) max = Math.max(max, idx!.getX(i)!);
    expect(max).toBeLessThan(pos.count);
  });

  it('puts every ring vertex on a limb surface: near a node, at most a trunk radius away', () => {
    const r = growOakSC(SMALL);
    const g = buildSCTubes(r, OAK_SC_TUBES_V1, SMALL, new THREE.Color()).geo;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const maxR = OAK_SC_V1.trunkRadiusM + 1e-3;
    let worst = 0;
    for (let v = 0; v < pos.count; v += 37) {
      let best = Infinity;
      for (let i = 0; i < r.count; i++) {
        const d = Math.hypot(pos.getX(v)! - r.pos[i * 3]!, pos.getY(v)! - r.pos[i * 3 + 1]!, pos.getZ(v)! - r.pos[i * 3 + 2]!);
        if (d < best) best = d;
      }
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThanOrEqual(maxR); // no vertex floats free of the skeleton
  });

  it('runs bark uv in METRES on both axes (the L9 squash fix)', () => {
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    const vMax = (uv.array as Float32Array).reduce((m, v, i) => (i % 2 ? Math.max(m, v) : m), 0);
    const uMax = (uv.array as Float32Array).reduce((m, v, i) => (i % 2 ? m : Math.max(m, v)), 0);
    // v is arc length up the tree / tileM: a 12 m oak must run many tiles, not 0..1
    expect(vMax * OAK_SC_TUBES_V1.tileM).toBeGreaterThan(8);
    // u is the arc round the limb / tileArcM: at most a couple of tiles even on the trunk
    expect(uMax).toBeLessThan(2 * Math.PI * OAK_SC_V1.trunkRadiusM * 3);
  });

  it('SC2b-fix: no triangle carries uv from two atlas rectangles', () => {
    /* One ring per node, and a chain's first ring used to be skinned to its PARENT's vertices -
     * those carry the parent's rectangle, so every texel between the two rectangles got squeezed
     * into one ring height: the dark COLLAR at every junction. The mesh now emits a start ring per
     * chain, so this is a property of the geometry, not of a plate someone has to squint at. */
    const r = growOakSC(SMALL);
    const atlas = buildSCBarkAtlas(r, SMALL, OAK_BARK_SC_V1);
    const mesh = buildSCTubes(r, OAK_SC_TUBES_V1, SMALL, new THREE.Color(0.4, 0.3, 0.2), atlas.nodeUv);
    const uv = mesh.geo.getAttribute('uv') as THREE.BufferAttribute;
    const idx = mesh.geo.getIndex() as THREE.BufferAttribute;
    const rects = [...atlas.chains, atlas.plain].map((c) => [c.x / atlas.w, (c.x + c.w) / atlas.w, c.y / atlas.h, (c.y + c.h) / atlas.h] as const);
    const pad = 2 / atlas.w + 2 / atlas.h;
    const inRect = (i: number, rc: readonly [number, number, number, number]): boolean => {
      const u = uv.getX(i), v = uv.getY(i);
      return u >= rc[0] - pad && u <= rc[1] + pad && v >= rc[2] - pad && v <= rc[3] + pad;
    };
    let bad = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
      let ok = false;
      for (const rc of rects) {
        if (!inRect(a, rc)) continue;
        if (inRect(b, rc) && inRect(c, rc)) { ok = true; break; }
      }
      if (!ok) bad++;
    }
    expect(bad).toBe(0);
    // and the start rings are really there: one per chain head that has a parent ring
    expect(mesh.info.verts).toBeGreaterThan(geo.getAttribute('position').count);
  });
});
