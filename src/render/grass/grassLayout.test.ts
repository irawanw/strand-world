/* grassLayout.test.ts - the no-pop contract for the
 * grass LOD. The user's complaint was that the meadow blinks while walking: the old
 * tier ladder drew 4096 blades inside 16 m and 1024 outside, so one frame deleted
 * three quarters of the field. The contract that makes that impossible is that the
 * number of blades actually drawn is CONTINUOUS in the camera distance, and that
 * crossing a tier boundary never lowers it. Pinned here because the alternative is
 * judging a blink from six screenshots.
 *
 * How to change safely: if you change `tiers` or `bladesNear` in config/grass.ts,
 * these numbers move with them - that is the point. If a change makes the
 * continuity test fail, the shader's `rank > share` test and the CPU tier pick are
 * no longer the same rule; fix grassLayout.tierFor, not the test. */
import { describe, expect, it } from 'vitest';
import { GRASS_V1 } from '../../config/grass';
import { REAL_V1 } from '../../config/realism';
import {
  FAN,
  FAN_NEAR,
  curveTiers,
  fansForTier,
  formFadeRanges,
  rowsForTier,
  rowsNearReal,
  rowsTipHeavy,
  ROWS_CURVE,
  ROWS_LEAF,
  ROWS_TURF,
  grassShare,
  layoutParams,
  patchInRange,
  patchTierDist,
  tierDistances,
  tierFor,
  slotPrefix,
  tierMarginM,
  vertsPerSlotForTier,
  widthBoost
} from './grassLayout';
import { makeBladeGeo } from './grassGeometry';

const kind = GRASS_V1.grass;
const layout = layoutParams(kind);
const bounds = tierDistances(kind);

/** How many blades a patch at `d` actually submits: the tier's slot count, cut by
 * the share the shader applies per slot (`rank > share` with rank in [0,1)). */
const drawn = (d: number): number =>
  Math.min(kind.tiers[tierFor(d, bounds)]!.blades, grassShare(d, layout) * kind.bladesNear);

describe('grassShare', () => {
  it('is full inside r0 and never below the floor', () => {
    expect(grassShare(0, layout)).toBe(1);
    expect(grassShare(layout.r0, layout)).toBe(1);
    expect(grassShare(1e6, layout)).toBe(layout.sMin);
    expect(layout.sMin).toBeGreaterThan(0);
  });

  it('falls monotonically out to the draw distance', () => {
    let prev = 1;
    for (let d = 0; d <= kind.farM; d += 0.25) {
      const s = grassShare(d, layout);
      expect(s).toBeLessThanOrEqual(prev + 1e-12);
      expect(s).toBeGreaterThanOrEqual(layout.sMin);
      prev = s;
    }
  });
});

describe('the drawn blade count', () => {
  it('has no step at any tier boundary', () => {
    // The frames the user saw: standing at 15.9 m and 16.1 m of a patch. The tier
    // changes there, so the two must still agree on how much grass exists.
    for (const b of bounds) {
      expect(Math.abs(drawn(b - 1e-6) - drawn(b + 1e-6))).toBeLessThan(1);
    }
  });

  it('changes by less than 3 % per 10 cm of walk, everywhere', () => {
    for (let d = 0; d + 0.1 <= kind.farM; d += 0.1) {
      const a = drawn(d);
      const b = drawn(d + 0.1);
      expect(Math.abs(b - a)).toBeLessThan(0.03 * a + 1);
    }
  });

  it('keeps a whole near tier at the eye and thins to a real number at farM', () => {
    expect(drawn(0)).toBe(kind.bladesNear);
    expect(drawn(kind.farM)).toBeGreaterThanOrEqual(
      layout.sMin * kind.bladesNear * 0.99
    );
    expect(drawn(kind.farM)).toBeLessThan(kind.bladesNear);
  });
});

describe('tierFor', () => {
  it('picks the sparsest tier that still has enough slots', () => {
    kind.tiers.forEach((t, i) => {
      // At its own boundary a tier must cover the need exactly; inside it, a
      // denser tier is required and tierFor must say so.
      expect(t.blades + 1e-6).toBeGreaterThanOrEqual(
        grassShare(bounds[i]!, layout) * kind.bladesNear
      );
      if (i > 0) {
        expect(tierFor(bounds[i]! - 0.001, bounds)).toBe(i - 1);
      }
      expect(tierFor(bounds[i]! + 0.001, bounds)).toBe(i);
    });
    expect(tierFor(0, bounds)).toBe(0);
  });

  it('leaves the last tier a band to draw in', () => {
    expect(bounds[bounds.length - 1]!).toBeLessThan(kind.farM);
    expect(tierFor(kind.farM, bounds)).toBe(kind.tiers.length - 1);
  });
});

/* 11-03: the tests above model a patch as
 * ONE point at its centre. A patch is patchM wide, so with the tier picked by the
 * centre, the blades on its near side asked for up to twice the slots the tier
 * held, and half of them blinked out the frame the patch crossed 12.7 m. These
 * pin the invariant per BLADE: wherever the camera stands, and wherever in the
 * patch a blade sits (plus the clump pull and the camera's walk before the next
 * re-bucket), the tier patchTierDist picks holds every slot that blade's share
 * wants. */
describe('patchTierDist (every blade of a patch, not its centre)', () => {
  const patchM = GRASS_V1.patchM;
  const staleM = GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM;
  const margin = tierMarginM(staleM, kind.clumpCellM);

  it('never tiers a patch below what its nearest blade needs', () => {
    let worst = 0;
    for (let cx = 0; cx < patchM; cx += 0.37) {
      for (let ix = -4; ix <= 4; ix++) {
        for (let iz = -4; iz <= 4; iz++) {
          const ti = tierFor(patchTierDist(ix, iz, patchM, cx, 0.3, margin), bounds);
          const cap = kind.tiers[ti]!.blades;
          // blades anywhere in the patch, pulled up to clumpCellM outside it, seen
          // from a camera up to staleM from the pose the buckets were baked at
          for (let u = -kind.clumpCellM; u <= patchM + kind.clumpCellM; u += 0.5) {
            for (let v = -kind.clumpCellM; v <= patchM + kind.clumpCellM; v += 0.5) {
              const bx = ix * patchM + u;
              const bz = iz * patchM + v;
              const dB = Math.max(
                0,
                Math.hypot(bx - cx, bz - 0.3) - staleM
              );
              const need = grassShare(dB, layout) * kind.bladesNear;
              worst = Math.max(worst, need - cap);
            }
          }
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(1e-6);
  });

  it('fails the per-blade check when tiered by the centre (the 11-03 pop)', () => {
    // A patch whose CENTRE just crossed tier 1's boundary: its near edge is
    // patchM/2 closer, where the share wants far more than tier 1's slots.
    const b1 = bounds[1]!;
    const need = grassShare(b1 - patchM / 2, layout) * kind.bladesNear;
    expect(need).toBeGreaterThan(kind.tiers[1]!.blades * 1.5);
  });

  it('is 0 inside the patch and the near-edge distance outside it', () => {
    expect(patchTierDist(0, 0, 8, 4, 4, 0)).toBe(0);
    expect(patchTierDist(2, 0, 8, 4, 4, 0)).toBeCloseTo(12, 9);
    expect(patchTierDist(2, 0, 8, 4, 4, 3)).toBeCloseTo(9, 9);
    expect(patchTierDist(2, 2, 8, 0, 0, 0)).toBeCloseTo(Math.hypot(16, 16), 9);
  });
});

/* 11-03: the turf ring (farM 8) was ranged by the patch
 * centre, so whole patches left while blades 2-5 m away were fully opaque. Pin:
 * any blade the shader still draws (vKeep > 0, i.e. d < farM, even after the
 * camera walks up to rebuildDistM + bakeWalkM toward it) sits in a patch
 * patchInRange keeps. */
describe('patchInRange (no patch leaves while a blade is visible)', () => {
  const patchM = GRASS_V1.patchM;
  for (const name of ['grass', 'moss', 'turf'] as const) {
    it(`keeps every visible ${name} blade`, () => {
      const k = GRASS_V1[name];
      const margin = tierMarginM(GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM, k.clumpCellM);
      const r = Math.ceil(k.farM / patchM) + 2;
      let bad = 0;
      for (let cx = 0; cx < patchM; cx += 0.61) {
        for (let ix = -r; ix <= r; ix++) {
          for (let iz = -r; iz <= r; iz++) {
            if (patchInRange(ix, iz, patchM, cx, 0.3, k.farM, margin)) continue;
            for (let u = -k.clumpCellM; u <= patchM + k.clumpCellM; u += 0.5) {
              for (let v = -k.clumpCellM; v <= patchM + k.clumpCellM; v += 0.5) {
                const d =
                  Math.hypot(ix * patchM + u - cx, iz * patchM + v - 0.3) -
                  (GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM);
                if (d < k.farM) bad++;
              }
            }
          }
        }
      }
      expect(bad).toBe(0);
    });
  }

  it('the old centre test drops a turf patch with opaque blades (the bug)', () => {
    const t = GRASS_V1.turf;
    // patch [0, 8]^2, camera 8.1 m from its centre: the near edge is 4.1 m out,
    // inside the full-opacity band (< farM - fadeM), yet the centre is past farM
    const camX = 4 - 8.1;
    expect(4 - camX).toBeGreaterThan(t.farM);
    expect(0 - camX).toBeLessThan(t.farM - t.fadeM);
    expect(patchInRange(0, 0, patchM, camX, 4, t.farM, 0)).toBe(true);
  });
});

describe('widthBoost', () => {
  it('widens survivors within the cap so coverage holds while the count falls', () => {
    expect(widthBoost(1, kind)).toBe(1);
    // 1/sqrt(0.25) = 2, held to the cap since 10-31 (wide far survivors read
    // as rock pyramids; the cap is 1.25 now - corn-leaf fix). A share
    // above 1/cap^2 is still unclamped - derive it, never pin the constant.
    expect(widthBoost(0.25, kind)).toBeCloseTo(Math.min(2, kind.widthBoostMax));
    const open = 1.3 / kind.widthBoostMax ** 2;
    expect(widthBoost(open, kind)).toBeCloseTo(1 / Math.sqrt(open));
    expect(widthBoost(1e-4, kind)).toBeLessThanOrEqual(kind.widthBoostMax);
  });
});

describe('moss reads the same curve', () => {
  const m = GRASS_V1.moss;
  const ml = layoutParams(m);
  const mb = tierDistances(m);

  it('thins tufts continuously, and every tier gets its band', () => {
    expect(grassShare(0, ml)).toBe(1);
    expect(mb[mb.length - 1]!).toBeLessThan(m.farM);
    let prev = 1;
    for (let d = 0; d <= m.farM; d += 0.25) {
      const s = grassShare(d, ml);
      expect(s).toBeLessThanOrEqual(prev + 1e-12);
      prev = s;
    }
  });
});

/* The planner's swap rule: tier t draws for dNear in [b[t], b[t+1]), and a
 * blade of a tier-t patch sits at d >= b[t] + bladeMarginM (patchTierDist +
 * clump pull), so EVERY form a tier loses on entry may fade over
 * [k b[t], b[t] + bladeMarginM] - complete by the first blade the new tier
 * can host, so the swap happens on blades that already look like the next
 * tier. The leaf (fan 3) fades down its stem, not by tier. */
describe('formFadeRanges ends every window at the swap margin, both kinds', () => {
  const m = GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM;
  for (const name of ['grass', 'moss'] as const) {
    const k = GRASS_V1[name];
    const b = tierDistances(k);
    const n = curveTiers(k);
    const fades = formFadeRanges(k, m);
    it(`${name}: curve->flat ends by the first flat tier's entry`, () => {
      if (b.length <= n) return; // all tiers curved: no swap to cover
      expect(fades.lin[1]).toBeCloseTo(b[n]!, 9);
      expect(fades.lin[0]).toBeLessThan(fades.lin[1]);
    });
    it(`${name}: every fan drop ends at its tier's blade bound`, () => {
      const drop = (fan: number): number => {
        for (let t = 1; t < b.length; t++) if (fansForTier(t, n) <= fan) return t;
        return -1;
      };
      for (const [fan, win] of [
        [3, fades.fan3],
        [2, fades.fan2]
      ] as const) {
        const t = drop(fan);
        if (t < 1) expect(win[0]).toBeGreaterThan(1e5); // never dropped: no-op window
        else expect(win[1]).toBeCloseTo(b[t]! + m, 9);
      }
    });
  }
});

describe('per-tier blade form (R1e form near, G2 fan ladder far)', () => {
  it('gives the near tier the leaf fan and thins the fan with the tier', () => {
    expect(fansForTier(0)).toBe(FAN_NEAR); // aFan = 3 is the leaf, tier 0 only
    expect(fansForTier(1)).toBe(FAN);
    expect(fansForTier(2)).toBe(2);
    expect(fansForTier(3)).toBe(1);
  });

  it('keeps the near tier inside its vertex budget: 4x tier 1, no more', () => {
    // C: the kink fix needs tip-dense rows, but the
    // LEAF fan pays only ROWS_LEAF (3): 3 stem fans x 7 + 1 leaf x 3 = 24 rows
    // = 48 against 12 = 4.0 (the first 7-row cut measured +0.61 ms GPU on
    // walk_path against the +0.3 gate; the leaf arm buys it back).
    expect(vertsPerSlotForTier(0) / vertsPerSlotForTier(1)).toBeLessThanOrEqual(4.0);
    // and the cost must never RISE with distance: each step out is the same form
    // with a smaller fan, never a bigger one.
    for (let t = 1; t < kind.tiers.length; t++)
      expect(vertsPerSlotForTier(t)).toBeLessThanOrEqual(vertsPerSlotForTier(t - 1));
  });

  it('the indexed geometry matches the row twin: verts per slot == twin count', () => {
    // vertsPerSlotForTier counts ROW vertices (2 columns each); the blade
    // builder must produce exactly that pool.
    const n = curveTiers(kind);
    for (let t = 0; t < kind.tiers.length; t++) {
      const geo = makeBladeGeo(1, fansForTier(t, n), rowsForTier(t, n), t === 0 ? ROWS_LEAF : undefined);
      expect(geo.getAttribute('position')!.count).toBe(vertsPerSlotForTier(t, n));
    }
  });
});

/* the near density is now WORLD
 * grass (16384 slots, r0 6.75) instead of a camera-centred lattice, with a
 * second CURVED tier so the curve->flat swap stays out at ~13.5 m. */
describe('curved tier ladder (NEAR-X2)', () => {
  const n = curveTiers(kind);
  it('keeps the first two tiers curved and only tier 0 carries the leaf', () => {
    expect(n).toBe(2);
    expect(fansForTier(0, n)).toBe(FAN_NEAR);
    expect(fansForTier(1, n)).toBe(FAN);
    expect(rowsForTier(1, n)).toBe(ROWS_CURVE);
    expect(fansForTier(2, n)).toBe(FAN);
    expect(fansForTier(3, n)).toBe(2);
    for (let t = 1; t < kind.tiers.length; t++)
      expect(vertsPerSlotForTier(t, n)).toBeLessThanOrEqual(vertsPerSlotForTier(t - 1, n));
  });
  it('drops the leaf only after it has shrunk to nothing (leaf fade ends at r0)', () => {
    // shootFade in grass.vert: the leaf is height 0 from d >= r0; tier 1 starts
    // at bounds[1], and no tier-1 blade is nearer than that
    expect(layout.r0).toBeLessThan(bounds[1]!);
  });
  it('blends to the flat form before tier 2 hosts a blade', () => {
    const m = GRASS_V1.rebuildDistM + GRASS_V1.bakeWalkM;
    const { lin, fan2 } = formFadeRanges(kind, m);
    expect(lin[1]).toBeCloseTo(bounds[n]!, 9); // fade done by tier n's entry
    expect(lin[0]).toBeGreaterThanOrEqual(layout.r0); // the form holds through the full-density field
    expect(fan2[1]).toBeCloseTo(bounds[n + 1]! + m, 9); // tier n+1 min blade dist
  });
});

/* ── L1(a): the slot prefix ──────────────────────────────────────────────
 * `slotPrefix` decides how many leading slots a patch SUBMITS; the shader
 * (bladePlace.glsl) still decides which of them SURVIVE (`rank <= share`).
 * The prefix must be a superset of the survivors at every blade distance the
 * patch can reach, and tight enough to be worth the split. */

/** Literal re-implementation of the shader gate, from bladePlace.glsl:
 * share = iQuality * (d <= r0 ? 1 : clamp(r0^2/d^2, sMin, 1)), keep iff
 * (aBlade + 0.5) / uBladesNear <= share. */
const shaderKeeps = (slot: number, quality: number, d: number, bladesNear: number): boolean => {
  const share = quality *
    (d <= layout.r0 ? 1 : Math.min(1, Math.max(layout.sMin, (layout.r0 * layout.r0) / (d * d))));
  return (slot + 0.5) / bladesNear <= share;
};

const keptCount = (quality: number, d: number, bladesNear: number, tierBlades: number): number => {
  let n = 0;
  for (let s = 0; s < tierBlades; s++) if (shaderKeeps(s, quality, d, bladesNear)) n++;
  return n;
};

describe('slotPrefix (CPU twin of the shader rank gate)', () => {
  it('covers every slot the shader can keep at the patch nearest distance', () => {
    for (const quality of [0.25, 0.6, 1])
      for (const d of [1, layout.r0, layout.r0 + 1, 30, 90, 400]) {
        const tb = kind.tiers[tierFor(d, bounds)]!.blades;
        expect(slotPrefix(quality, d, layout, kind.bladesNear, tb)).toBeGreaterThanOrEqual(
          keptCount(quality, d, kind.bladesNear, tb)
        );
      }
  });
  it('covers every slot anywhere in the patch (d >= dNear, share only falls)', () => {
    // a blade may sit up to patchM*sqrt(2) beyond the nearest-point distance
    for (const quality of [0.5, 1])
      for (const dNear of [2, 8, 20]) {
        const tb = kind.tiers[tierFor(dNear, bounds)]!.blades;
        const prefix = slotPrefix(quality, dNear, layout, kind.bladesNear, tb);
        for (const d of [dNear, dNear + 8, dNear + 23])
          expect(prefix).toBeGreaterThanOrEqual(keptCount(quality, d, kind.bladesNear, tb));
      }
  });
  it('is tight: at most 2 slots beyond what survives at the nearest point', () => {
    for (const quality of [0.3, 1])
      for (const d of [layout.r0 * 0.5, layout.r0, 25, 60, 200]) {
        const tb = kind.tiers[tierFor(d, bounds)]!.blades;
        const prefix = slotPrefix(quality, d, layout, kind.bladesNear, tb);
        expect(prefix - keptCount(quality, d, kind.bladesNear, tb)).toBeLessThanOrEqual(2);
      }
  });
  it('respects the tier cap and the empty-patch floor', () => {
    // a far patch on the far tier: the ladder length is the hard bound
    expect(slotPrefix(1, 0.001, layout, kind.bladesNear, 256)).toBe(256);
    // a dead patch still submits its one +1 slack slot (the shader culls it)
    expect(slotPrefix(0, 10, layout, kind.bladesNear, 4096)).toBe(1);
  });
});

/* CP2.2b R2 (planner 05:30): the real-mode row ladders. The blade is a polyline
 * of its arch, so the rows are where the kinks are - and the kinks are what the
 * user sees as an elbow at the worm cam. Two invariants matter more than the
 * look: the CURVED ladder keeps its row COUNT (every buffer size, vertex count
 * and index stream downstream reads that count), and the unarmed arm never comes
 * through here at all (grassKinds / nearGrassSystem pass the shipped constants). */
describe('rowsTipHeavy (CP2.2b R2)', () => {
  const EXP = 1.6; // GRASS_SHAPE_REAL.rowTipExp
  it('starts at the root, ends at the tip, and never goes backwards', () => {
    const rows = rowsTipHeavy(ROWS_CURVE.length, EXP);
    expect(rows[0]).toBe(0);
    expect(rows[rows.length - 1]).toBe(1);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!).toBeGreaterThan(rows[i - 1]!);
  });
  it('keeps the row count, so no buffer or index stream moves', () => {
    expect(rowsTipHeavy(ROWS_CURVE.length, EXP)).toHaveLength(ROWS_CURVE.length);
    expect(rowsForTier(0, 1, rowsTipHeavy(ROWS_CURVE.length, EXP))).toHaveLength(
      ROWS_CURVE.length
    );
  });
  it('packs rows toward the tip: every gap is shorter than the one below it', () => {
    const rows = rowsTipHeavy(ROWS_CURVE.length, EXP);
    for (let i = 2; i < rows.length; i++)
      expect(rows[i]! - rows[i - 1]!).toBeLessThan(rows[i - 1]! - rows[i - 2]!);
  });
  it('gives the near lattice its extra rows only while it is short', () => {
    // ROWS_TURF is 4 rows, rowMinRows 6: with extra 2 the rule fires and grows it to 6.
    const near = rowsNearReal(EXP, 2, 6);
    expect(near).toHaveLength(ROWS_TURF.length + 2);
    expect(near[0]).toBe(0);
    expect(near[near.length - 1]).toBe(1);
    // a ladder already at the floor keeps its count (mid/far tiers are untouched)
    expect(rowsNearReal(EXP, 2, ROWS_TURF.length)).toHaveLength(ROWS_TURF.length);
    /* RL2.2b2 (planner 07:10): the SHIPPED extra is 0 - CP2.2b measured the +2 at
     * +0.75 ms at c1 (5 pairs, both orders) for +196 608 triangles/frame and the
     * worm crop still showed the corner. So the near lattice keeps its shipped row
     * COUNT and only re-spaces it: same vertex count as live, tip-heavy bands. */
    const shipped = rowsNearReal(
      REAL_V1.grass.shape.rowTipExp,
      REAL_V1.grass.shape.rowNearExtra,
      REAL_V1.grass.shape.rowMinRows
    );
    expect(shipped).toHaveLength(ROWS_TURF.length);
    expect(shipped[1]!).toBeGreaterThan(ROWS_TURF[1]!);
  });
});
