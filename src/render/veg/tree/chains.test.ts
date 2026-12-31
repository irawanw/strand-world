/* chains.test.ts - OAK3-4 gates: the skeleton becomes a sane tube input, and the EMITTED
 * vertices pass the §6 gates (TREE_ARCH): ring step <= 8 % of tree height and stub ratio
 * <= 1.6, both measured through the geometry's own `vnode` attribute - the surface the eye
 * sees, not a re-derivation from the skeleton. Plus the exactness that makes the mapping
 * trustworthy: node i+1 IS metamer i's p1, links survive, domes close the visible tips,
 * and the whole thing is a pure function of (skeleton, radii). */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OAK_SC_TUBES_V1, OAK_SC_V1 } from '../../../config/oakSC';
import { SOTM_ROW_V1 } from '../../../config/trees/heroRow';
import { buildSCTubes } from '../scTubes';
import type { SCResult } from '../spaceColonize';
import { buildChains } from './chains';
import { growTo } from './grow';
import { pipeRadii } from './radii';
import type { Metamer, Skeleton } from './types';

function mm(p: Partial<Metamer>): Metamer {
  return { parent: -1, main: -1, lat: -1, p0: [0, 0, 0], p1: [0, 1, 0], dir: [0, 1, 0], order: 0, year: 0, q: 0, v: 0, apicalAlive: true, latAlive: true, ...p };
}

/** trunk -> limb -> thick twig tip (dome), plus a thin twig tip off the limb (builder's skip). */
function stick(): { sk: Skeleton; r: Float32Array } {
  const m: Metamer[] = [
    mm({ p0: [0, 0, 0], p1: [0, 1, 0], main: 1 }), // 0 trunk base
    mm({ parent: 0, p0: [0, 1, 0], p1: [0.6, 1.5, 0], dir: [0.8, 0.6, 0], order: 1, main: 2, lat: 3 }), // 1 limb
    mm({ parent: 1, p0: [0.6, 1.5, 0], p1: [1.1, 1.7, 0], dir: [0.928, 0.371, 0], order: 2 }), // 2 THICK tip -> dome
    mm({ parent: 1, p0: [0.6, 1.5, 0], p1: [0.6, 1.7, 0.2], dir: [0, 0.707, 0.707], order: 2 }), // 3 thin tip -> skip
  ];
  return { sk: { m }, r: Float32Array.from([0.5, 0.2, 0.05, 0.001]) };
}

describe('chains: the mapping is exact', () => {
  it('node i+1 is metamer i p1, parents shift by one, levels are orders', () => {
    const { sk, r } = stick();
    const cs = buildChains(sk, { r }, 0.01);
    expect(cs.count).toBe(1 + 4 + 2); // base disc + 4 metamers + one domed tip
    expect([cs.pos[0], cs.pos[1], cs.pos[2]]).toEqual([0, 0, 0]); // base disc = root p0
    for (let i = 0; i < 4; i++) {
      for (let c = 0; c < 3; c++) expect(cs.pos[(i + 1) * 3 + c]!).toBeCloseTo(sk.m[i]!.p1[c]!, 6);
      expect(cs.parent[i + 1]).toBe(sk.m[i]!.parent + 1);
      expect(cs.level[i + 1]).toBe(sk.m[i]!.order);
      expect(cs.metamer[i + 1]).toBe(i);
      expect(cs.radius[i + 1]).toBe(r[i]!);
    }
    expect(cs.parent[0]).toBe(-1);
  });

  it('tips: only thick ones get the 2-ring dome, shrinking along dir', () => {
    const { sk, r } = stick();
    const cs = buildChains(sk, { r }, 0.01);
    const a = 5, b = 6; // dome nodes appended after 1 + n
    expect(cs.parent[a]).toBe(3); // node of the thick tip (metamer 2)
    expect(cs.parent[b]).toBe(a);
    expect(cs.radius[a]).toBeGreaterThan(cs.radius[b]!);
    expect(cs.metamer[a]).toBe(-1);
    expect(cs.domedTips).toBe(1); // the 0.001-radius twig is left to the builder's tip skip
    const tip = sk.m[2]!;
    expect(cs.pos[b * 3 + 1]).toBeCloseTo(tip.p1[1] + tip.dir[1] * 0.05 * 1.15, 6);
  });

  it('is a pure function: same skeleton, same arrays', () => {
    const { sk, r } = stick();
    expect(Array.from(buildChains(sk, { r }, 0.01).pos)).toEqual(Array.from(buildChains(sk, { r }, 0.01).pos));
  });

  it('rule A.1 (OAK3-5a): the thickest child carries the chain through its join', () => {
    const { sk, r } = stick();
    const cs = buildChains(sk, { r }, 0.01);
    // node 2 (the limb) forks to nodes 3 (r 0.05) and 4 (r 0.001): 3 carries, 4 does not.
    expect(cs.carry[3]).toBe(1);
    expect(cs.carry[4]).toBe(0);
    expect(cs.carry[0]).toBe(0); // the base disc has no parent chain to carry
  });
});

const g = growTo(SOTM_ROW_V1, 4242); // the committed 40-year oak (~2.5 s, same tree the plates draw)
const radii = pipeRadii(g.sk, SOTM_ROW_V1);
const trunkR = radii.r[0]!;
const cs = buildChains(g.sk, radii, Math.min(OAK_SC_TUBES_V1.tipSkipFrac * trunkR, SOTM_ROW_V1.tipRadiusM * 0.95)) // OAK3-3: 2.7 mm twigs sit under the trunk-relative skip; domes stay;
const res: SCResult = {
  scaffold: new Uint8Array(cs.count), count: cs.count, pos: cs.pos, parent: cs.parent,
  radius: cs.radius, level: cs.level, carry: cs.carry,
  stats: {
    nodes: cs.count, steps: g.stats.metamers, levels: 7, twigs: 0,
    crownWidthM: 0, crownHeightM: g.stats.heightM, widthOverHeight: g.stats.wOverH,
    crownWidthP95M: 0, widthP95OverHeight: g.stats.wOverH, splitHeightM: 0, widestY: 0, topY: g.stats.heightM,
    attractors: 0, killed: 0, ms: 0, topTaper: 0, baseTaper: 0, leaderLeanDeg: 0, leaders: 0, leaderRadii: [],
  }, // the tube builder reads the node arrays, not these
};
const built = buildSCTubes(res, OAK_SC_TUBES_V1, { ...OAK_SC_V1, trunkRadiusM: trunkR, heightM: g.stats.heightM }, new THREE.Color(0.4, 0.3, 0.2));

describe('chains -> scTubes: the 40-year oak becomes a bark mesh', () => {
  it('carries the hero attribute set PLUS the exposed vnode map', () => {
    const geo = built.geo;
    for (const name of ['position', 'normal', 'uv', 'aPart', 'aHeight', 'aBark', 'vnode']) {
      expect(geo.getAttribute(name), name).toBeDefined();
    }
    const vn = geo.getAttribute('vnode') as THREE.BufferAttribute;
    expect(new Set(Array.from(vn.array as Int32Array)).size).toBeGreaterThan(cs.count / 3); // most nodes got vertices
  });

  it('ring step: around any node\'s ring, no arc step exceeds 8 % of tree height', () => {
    // Same-vnode consecutive vertices are one ring walked round (plus its seam/axis/start/mid
    // extras); cross-vnode adjacency is the skin between rings, not a ring step.
    const pos = built.geo.getAttribute('position') as THREE.BufferAttribute;
    const vn = built.geo.getAttribute('vnode') as THREE.BufferAttribute;
    const h = g.stats.heightM;
    let worst = 0;
    for (let i = 1; i < pos.count; i++) {
      if (vn.getX(i) !== vn.getX(i - 1)) continue;
      const d = Math.hypot(
        pos.getX(i) - pos.getX(i - 1),
        pos.getY(i) - pos.getY(i - 1),
        pos.getZ(i) - pos.getZ(i - 1),
      );
      if (d > worst) worst = d;
    }
    expect(worst).toBeLessThanOrEqual(0.08 * h);
  });

  it('stub ratio: no emitted node is fatter than 1.6x its parent ring (no visible stubs)', () => {
    const vn = built.geo.getAttribute('vnode') as THREE.BufferAttribute;
    const seen = new Set<number>();
    for (let i = 0; i < vn.count; i++) seen.add(vn.getX(i)!);
    for (const v of seen) {
      if (v <= 0 || cs.parent[v]! < 0) continue;
      expect(cs.radius[v]! / cs.radius[cs.parent[v]!]!, `node ${v}`).toBeLessThanOrEqual(1.6);
    }
  });

  it('the mesh is closed data: finite, indexed, domed tips present', () => {
    const pos = built.geo.getAttribute('position') as THREE.BufferAttribute;
    expect(built.info.tris).toBeGreaterThan(10_000);
    expect(Array.from(pos.array as Float32Array).every(Number.isFinite)).toBe(true);
    expect(cs.domedTips).toBeGreaterThan(0);
    expect(built.geo.getIndex()!.count).toBe(built.info.tris * 3);
  });

  it('OAK3-5a gate: NO open loop anywhere (boundary edges = 0, tools/oak_mesh_holes.mjs)', () => {
    // A boundary edge is a triangle edge used by exactly ONE triangle: holes, uncapped ends and
    // open annuli all show up here. Counted on QUANTISED POSITIONS (a ring's uv-seam duplicate is
    // the same surface point; index-keyed counting reports it as an open edge on every ring).
    // This is the task gate "every chain end has r <= tipSkipM or a cap" in its strong form: the
    // emitted surface itself is closed, so the bole-top pale ring cannot come back.
    const idx = built.geo.getIndex()!.array as Uint32Array;
    const pos = built.geo.getAttribute('position') as THREE.BufferAttribute;
    const Q = 1e5;
    const vkey: string[] = new Array(pos.count);
    for (let v = 0; v < pos.count; v++) vkey[v] = `${Math.round(pos.getX(v)! * Q)},${Math.round(pos.getY(v)! * Q)},${Math.round(pos.getZ(v)! * Q)}`;
    const seen = new Map<string, number>();
    for (let t = 0; t < idx.length; t += 3) {
      const tri = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
      for (let e = 0; e < 3; e++) {
        const ka = vkey[tri[e]!]!,
          kb = vkey[tri[(e + 1) % 3]!]!;
        if (ka === kb) continue; // degenerate (radius-0) rim edge
        const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
    }
    // OPEN = used by exactly ONE triangle. A fork arc used 3+ times is the SC2 fork overlap
    // (children share the parent ring), not a hole - the toggle version of this count reported
    // 13k false holes on fork arcs (oak_mesh_holes.mjs, OAK3-5a).
    const open = [...seen.entries()].filter(([, c]) => c === 1);
    expect(open.length, `open edges: ${open.slice(0, 4).map((e) => e[0]).join('  ')}`).toBe(0);
    // caps exist (thin chain ends + the trunk bottom); the thick ones are gone because rule A.1
    // carries the chain into the thickest child - tools/oak_mesh_holes.mjs lists what is left.
    expect(built.info.caps).toBeGreaterThan(0);
  });
});
