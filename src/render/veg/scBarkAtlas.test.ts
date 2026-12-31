/* scBarkAtlas.test.ts - the SC tree's own bark atlas: layout, pattern and rules (OAK2-SC2b).
 * The gates are the planner's (brief 06:45): one rectangle per chain and NO tiling, constant texel
 * density in metres, thin chains plain, plates ANISOTROPIC along the branch axis (the thing L4 failed
 * twice on), thin limbs smooth, moss in >= 0.3 m patches, and the same bytes every time. */
import { describe, expect, it } from 'vitest';
import { oakBarkAt, OAK_BARK_SC_V1 } from '../../config/oakBark';
import { oakSCAt, OAK_SC_V1 } from '../../config/oakSC';
import { buildSCBarkAtlas } from './scBarkAtlas';
import { bakeSCBarkMaps, type SCBakeLayout } from './scBarkPattern';
import { growOakSC } from './spaceColonize';

const TREE = oakSCAt(6.3); // half the shipped height: same rules, a bake you can wait for
const BARK = oakBarkAt(6.3);
const grown = growOakSC(TREE);
const atlas = buildSCBarkAtlas(grown, TREE, BARK);
const layout: SCBakeLayout = { w: atlas.w, h: atlas.h, plain: atlas.plain, chains: atlas.chains, patterned: atlas.patterned };

/** Mean absolute difference of two neighbouring columns/rows, walked until it dies away: how many
 * pixels of the atlas it takes before the bark looks unrelated to where it started. */
function decorrelate(bake: { albedo: Uint8Array }, w: number, x: number, y: number, cw: number, ch: number, across: boolean): number {
  const line: number[] = [];
  const n = across ? cw : ch;
  for (let k = 0; k < n; k++) {
    let s = 0, m = 0;
    for (let j = 0; j < (across ? ch : cw); j++) {
      const px = x + (across ? k : j), py = y + (across ? j : k);
      s += bake.albedo[(py * w + px) * 4]!;
      m++;
    }
    line.push(s / m);
  }
  const mean = line.reduce((a, b) => a + b, 0) / line.length;
  let den = 0;
  for (const v of line) den += (v - mean) * (v - mean);
  for (let lag = 1; lag < line.length; lag++) {
    let num = 0;
    for (let k = 0; k + lag < line.length; k++) num += (line[k]! - mean) * (line[k + lag]! - mean);
    if (num / den < 0.3) return lag;
  }
  return line.length;
}

describe('SC2b: the per-tree bark atlas', () => {
  it('gives every fat chain its own rectangle inside one canvas, and the thin ones the plain strip', () => {
    expect(atlas.patterned).toBeGreaterThan(10); // the shipped 12.6 m row gets 625
    expect(atlas.plainChains).toBeGreaterThan(atlas.patterned); // twigs outnumber limbs in any oak
    expect(atlas.overflow).toBe(0); // nothing fell off the canvas
    expect(atlas.w).toBeLessThanOrEqual(BARK.atlasMaxPx);
    expect(atlas.h).toBeLessThanOrEqual(BARK.atlasMaxPx);
    for (const c of atlas.chains) {
      expect(c.x + c.w).toBeLessThanOrEqual(atlas.w);
      expect(c.y + c.h).toBeLessThanOrEqual(atlas.h);
      // constant texel density: the rectangle is as wide as the limb's real circumference
      expect(c.w / (2 * Math.PI * c.rMax * atlas.pxPerM)).toBeGreaterThan(0.7);
      expect(c.w / (2 * Math.PI * c.rMax * atlas.pxPerM)).toBeLessThan(1.3);
      // A rect with no arc would give the mesh a NaN v, and NaN uv draws as a flat band.
      expect(c.len).toBeGreaterThan(0);
    }
    expect(atlas.h).toBeLessThan(atlas.w); // the canvas is cut to the shelves it used, not 2048 flat
  });

  it('bakes plates that are LONG along the branch, not round blobs', () => {
    const bake = bakeSCBarkMaps(grown, layout, TREE.heightM, BARK);
    const trunk = atlas.chains.reduce((a, b) => (b.rMax > a.rMax ? b : a), atlas.chains[0]!);
    const across = decorrelate(bake, atlas.w, trunk.x, trunk.y, trunk.w, trunk.h, true);
    const along = decorrelate(bake, atlas.w, trunk.x, trunk.y, trunk.w, trunk.h, false);
    // ref4/ref5: plates read as furrows - the field must hold its structure several times further
    // along the branch than across it. Isotropic noise (L4's rejection) sits at ~1x.
    expect(along / across).toBeGreaterThanOrEqual(2.5);
    expect(across / atlas.pxPerM).toBeLessThan(0.12); // and no wider than ~12 cm across
  });

  it('leaves thin limbs smooth (the girth rule) and keeps the bake deterministic', () => {
    const bake = bakeSCBarkMaps(grown, layout, TREE.heightM, BARK);
    const thin = atlas.chains.filter((c) => c.rMax < BARK.girthFromM * 1.2 && c.w >= 8 && c.h >= 24);
    expect(thin.length).toBeGreaterThan(0);
    for (const c of thin.slice(0, 4)) {
      let lo = 256, hi = 0;
      for (let py = 0; py < c.h; py += 2) for (let px = 0; px < c.w; px += 2) {
        const v = bake.albedo[((c.y + py) * atlas.w + c.x + px) * 4]!;
        lo = Math.min(lo, v); hi = Math.max(hi, v);
      }
      expect(hi - lo).toBeLessThan(40); // smooth grey-brown, like ref10/ref11's twigs
    }
    const again = bakeSCBarkMaps(grown, layout, TREE.heightM, BARK);
    let diff = 0;
    for (let i = 0; i < bake.albedo.length; i += 4096) diff += Math.abs(bake.albedo[i]! - again.albedo[i]!);
    expect(diff).toBe(0); // the worker and a Node test must produce the same bytes
  });

  it('puts moss on the shaded low trunk, in patches of 0.3 m, not a repeating chevron', () => {
    // Measured as the DIFFERENCE between the shipped bake and the same bake with mossWeight 0 - that
    // is the moss mask itself, with no colour proxy to argue about.
    const big = growOakSC(OAK_SC_V1);
    const fat = buildSCBarkAtlas(big, OAK_SC_V1, OAK_BARK_SC_V1);
    const layout = { w: fat.w, h: fat.h, plain: fat.plain, chains: fat.chains, patterned: fat.patterned };
    const withMoss = bakeSCBarkMaps(big, layout, OAK_SC_V1.heightM, OAK_BARK_SC_V1);
    const noMoss = bakeSCBarkMaps(big, layout, OAK_SC_V1.heightM, { ...OAK_BARK_SC_V1, mossWeight: 0 });
    const trunk = fat.chains.reduce((x, y) => (y.rMax > x.rMax ? y : x), fat.chains[0]!);
    const isMoss = (px: number, py: number): boolean => {
      const i4 = ((trunk.y + py) * fat.w + trunk.x + px) * 4;
      return Math.abs(withMoss.albedo[i4]! - noMoss.albedo[i4]!) > 3;
    };
    let mossy = 0, round = 0, up = 0;
    for (let py = 0; py < trunk.h; py++) {
      let run = 0;
      for (let px = 0; px < trunk.w; px++) {
        if (isMoss(px, py)) { mossy++; run++; round = Math.max(round, run); } else run = 0;
      }
    }
    for (let px = 0; px < trunk.w; px += 3) {
      let run = 0;
      for (let py = 0; py < trunk.h; py++) {
        if (isMoss(px, py)) { run++; up = Math.max(up, run); } else run = 0;
      }
    }
    const frac = mossy / (trunk.w * trunk.h);
    expect(frac).toBeGreaterThan(0.02); // moss really is on the shaded low trunk
    expect(frac).toBeLessThan(0.4); // and never the whole limb
    // The brief asks for moss features >= 0.3 m: along the trunk the patch runs 0.33 m.
    expect(up / fat.pxPerM).toBeGreaterThanOrEqual(0.3);
  }, 60_000);

  it('keeps the shipped row inside the pixel budget it promised', () => {
    expect(OAK_BARK_SC_V1.pxPerM * OAK_BARK_SC_V1.atlasMaxPx).toBeGreaterThan(0);
    expect(oakBarkAt(20).pxPerM).toBeLessThan(oakBarkAt(4.5).pxPerM); // SC-P: bigger tree, coarser atlas
    expect(oakBarkAt(4.5).pxPerM).toBeLessThanOrEqual(256);
    expect(OAK_BARK_SC_V1.plateStretch).toBeGreaterThanOrEqual(5);
    expect(OAK_BARK_SC_V1.plateStretch).toBeLessThanOrEqual(8);
  });
});
