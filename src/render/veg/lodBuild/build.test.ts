/* build.test.ts - the generic builder's contract tests: determinism, monotonic levels,
 *   merged-geometry integrity, the growth cap, and the no-species ratchet.
 * Purpose: prove the builder is a reusable, kind-agnostic library before any renderer
 *   consumes its output. Invariants tested here are pinning the data contract, not looks.
 * How to change safely: a changed golden here means the builder's public contract moved. */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Simplifier } from './connected';
import type { ConnectedPart, ElementSet, ElementTemplate, KindParts, LodBuildCfg } from './types';
import { buildLevels, loadSimplifier } from './build';
import { buildElementLevels, flattenElements, bakeElements } from './elements';

let simp: Simplifier;
beforeAll(async () => { simp = await loadSimplifier(); });

function quadGrid(n: number): ConnectedPart {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [], node: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    pos.push(i / n * 8 - 4, 0, j / n * 8 - 4);
    nrm.push(0, 1, 0); uv.push(i / n, j / n); node.push(j * (n + 1) + i);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv),
    idx: new Uint32Array(idx), node: new Float32Array(node) };
}

function circle(n: number): Float32Array {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out[i * 2] = Math.cos(a); out[i * 2 + 1] = Math.sin(a); }
  return out;
}

function parts(): KindParts {
  const conn = quadGrid(24);
  const p: number[] = [], q: number[] = [], size: number[] = [], tmpl: number[] = [], axis: number[] = [], extra: number[] = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    p.push(i - 3.5, 0.6 + (j % 2) * 0.05, j - 3.5);
    q.push(0, 0, 0, 1); size.push(0.18); tmpl.push(0); axis.push(0);
    extra.push(1, (i * 8 + j) / 64);
  }
  const elements: ElementSet = { p: new Float32Array(p), q: new Float32Array(q),
    size: new Float32Array(size), tmpl: new Uint16Array(tmpl), axis: new Float32Array(axis),
    extra: new Float32Array(extra) };
  const templates: ElementTemplate[] = [
    { outline: [circle(12), circle(8), circle(4)] }
  ];
  return { connected: [conn], elements: [elements], templates,
    axes: { count: 1, nodeAxis: new Int32Array(conn.node.length).fill(0), rest: new Float32Array(12) } };
}

function cfg(): LodBuildCfg {
  return { levelCount: 3, errorM: [0.002, 0.02, 0.2], keepFrac: [1, 0.5, 0.2],
    tier: [0, 1, 2], maxGrowth: 2.5, attrWeights: [0.5, 0.5, 0.5, 0.08, 0.08],
    pxM: [0.002, 0.02, 0.2] };
}

describe('generic LOD builder', () => {
  it('is deterministic for the same inputs', () => {
    const a = buildLevels(parts(), cfg(), simp), b = buildLevels(parts(), cfg(), simp);
    expect(a.length).toBe(3);
    for (let k = 0; k < a.length; k++) {
      expect(Buffer.from(a[k]!.geo.pos.buffer)).toEqual(Buffer.from(b[k]!.geo.pos.buffer));
      expect(Buffer.from(a[k]!.geo.idx.buffer)).toEqual(Buffer.from(b[k]!.geo.idx.buffer));
    }
  });

  it('produces monotonically cheaper levels', () => {
    const L = buildLevels(parts(), cfg(), simp);
    expect(L[0]!.connectedTris).toBeGreaterThan(L[1]!.connectedTris!);
    expect(L[1]!.connectedTris).toBeGreaterThan(L[2]!.connectedTris!);
    expect(L[0]!.elements).toBeGreaterThanOrEqual(L[1]!.elements);
    expect(L[1]!.elements).toBeGreaterThanOrEqual(L[2]!.elements);
    expect(L[0]!.errorM).toBeLessThanOrEqual(L[1]!.errorM);
  });

  it('merges into one valid indexed geometry per level', () => {
    for (const L of buildLevels(parts(), cfg(), simp)) {
      const g = L.geo, v = g.pos.length / 3;
      expect(g.nrm.length).toBe(v * 3); expect(g.uv.length).toBe(v * 2);
      expect(g.aPart.length).toBe(v); expect(g.aAxis.length).toBe(v);
      expect(g.aLight.length).toBe(v); expect(g.aRank.length).toBe(v);
      expect(g.idx.length % 3).toBe(0);
      for (let i = 0; i < g.idx.length; i++) expect(g.idx[i]!).toBeLessThan(v);
      expect(g.aPart.includes(0)).toBe(true); expect(g.aPart.includes(1)).toBe(true);
      expect(L.tris).toBe(g.idx.length / 3);
    }
  });

  it('holds the volume-growth cap and keeps the floor set', () => {
    const f = flattenElements(parts().elements);
    const L = buildElementLevels(f, 2.5);
    expect(L.growth[0]).toBe(1);
    for (const g of L.growth) expect(g).toBeLessThanOrEqual(2.5);
    expect(L.growth.length).toBeGreaterThan(1);
    const fine = bakeElements(L, 0, 0, 1, parts().templates, null);
    const coarse = bakeElements(L, L.floorLevel, 2, 1, parts().templates, null);
    expect(coarse.count).toBeLessThan(fine.count);
    expect(coarse.idx.length / 3).toBeLessThan(fine.idx.length / 3);
  });

  it('still works with only elements or only connected parts', () => {
    const p = parts();
    const onlyConn = buildLevels({ ...p, elements: [], templates: [] }, cfg(), simp);
    expect(onlyConn[0]!.geo.aPart.includes(1)).toBe(false);
    const onlyElem = buildLevels({ ...p, connected: [] }, cfg(), simp);
    expect(onlyElem[0]!.geo.aPart.includes(0)).toBe(false);
    expect(onlyElem[0]!.geo.idx.length).toBeGreaterThan(0);
  });
});

describe('no-species ratchet', () => {
  it('names no kind in the builder code', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const spell = /\b(daisy|daisies|dandelions?|popp(y|ies)|yarrows?|clovers?|palms?|pines?|birch(es)?|oaks?|willows?|spruces?)\b/gi;
    for (const f of ['types.ts', 'connected.ts', 'elements.ts', 'merge.ts', 'build.ts']) {
      const src = fs.readFileSync(path.join(here, f), 'utf8');
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(`${f}: ${(code.match(spell) ?? []).join(',')}`).toBe(`${f}: `);
    }
  });
});
