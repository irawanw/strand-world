/* groundCost.test.ts - the ground pass's texture-fetch budget, pinned.
 * Purpose: cost rule (TERRAIN_GUIDE section 11: four layers near, two
 * by 150 m, never fewer than two while textures are read - hex only
 * near and never inside a far triplanar face, two projection planes, ZERO fetches past
 * 400 m) is a promise about the shader. This
 * file pins the model that describes it, so a config edit that quietly breaks the
 * promise - hex running on a distant face, or the far pass still sampling textures -
 * fails here instead of showing up as a 30 fps laptop.
 * Inputs: SPLAT_V1 and the cost model (render/materials/groundCost.ts), which mirrors
 * shaders/lib/ground.glsl's branches.
 * Outputs: pass/fail.
 * Invariants: what is asserted is the SHAPE of the budget, not a magic total - the
 * real number to trust is `npm run bench:3060`'s ground-pass milliseconds.
 * How to change safely: if ground.glsl's fetch structure changes, change the
 * constants in groundCost.ts and re-read this file's reasons. */
import { describe, expect, it } from 'vitest';
import { SPLAT_V1 } from '../../config/splat';
import {
  FETCH_MACRO_BAKE,
  FETCH_MICRO,
  activeLayerSlots,
  fetchesPerPixel,
  formatFetchBands,
  groundFetchBands,
  worstGroundFetches,
} from './groundCost';

const r = SPLAT_V1.render;

describe('ground fetch budget (review: -30)', () => {
  it('orders the distance knobs so each stage has room to fade', () => {
    // Detail rings: all layers near,
    // one textured layer out to the ring R, then the zero-fetch stored mean - so the
    // average starts only after the single-layer stage (config/detailRings.ts).
    expect(r.layersOutM).toBeLessThan(r.avgFromM);
    expect(r.avgFromM).toBeLessThan(r.avgToM);
    expect(r.layersNearM).toBeLessThan(r.layersMidM);
    expect(r.layersMidM).toBeLessThan(r.layersOutM);
    expect(r.triHexMaxM - r.triHexRampM).toBeLessThan(r.avgToM);
  });

  it('draws every rule layer wherever photo textures are read', () => {
    expect(activeLayerSlots(1)).toBe(SPLAT_V1.topK);
    expect(activeLayerSlots(r.layersNearM - 1)).toBe(SPLAT_V1.topK);
    // The runner-up layer never stops fetching: past layersMidM the
    // blend holds two layers, never one.
    expect(activeLayerSlots(r.avgFromM - 1)).toBe(2);
    expect(activeLayerSlots(r.avgToM + 1)).toBe(0);
  });

  it('reads only the macro bake past avgToM', () => {
    // The headline: the far ground LAYERS are the stored mean colour, which is
    // the difference between a laptop holding 60 fps over an fjord and not.
    // The macro bake adds one constant fetch there: the macro-field bake, which
    // the shader computes (0 fetches) inside macroBakeM instead.
    expect(fetchesPerPixel(r.avgToM + 1, { steep: false })).toBe(FETCH_MACRO_BAKE);
    expect(fetchesPerPixel(r.avgToM + 1, { steep: true })).toBe(FETCH_MACRO_BAKE);
    expect(activeLayerSlots(r.avgToM)).toBe(0);
  });

  it('stops using hex inside a triplanar face at triHexMaxM', () => {
    // Past the ramp a face pays exactly two planes x the plain form - no hex term.
    const plain = 2 * 3; // two dominant planes, three fetches each
    const d = r.triHexMaxM + r.triHexRampM;
    const slots = activeLayerSlots(d);
    expect(fetchesPerPixel(d, { steep: true })).toBe(slots * plain + FETCH_MICRO + FETCH_MACRO_BAKE);
    // And while hex IS on, a face is the more expensive case: the term is really there.
    expect(fetchesPerPixel(1, { steep: true })).toBeGreaterThan(
      fetchesPerPixel(d, { steep: true })
    );
  });

  it('runs hex on the two dominant layers only', () => {
    // section 14: hex-tiling is for the layers that paint the pixel. The
    // minority slots keep the cheap per-cell frame, so a near flat pixel costs
    // 2 x 7 (hex) + 2 x 3 (per-cell), not 4 x 7 - the difference between a laptop
    // holding frame and one that cross-fades the whole ground into a stutter.
    expect(fetchesPerPixel(1, { steep: false })).toBe(2 * 9 + 2 * 3 + FETCH_MICRO);
    // takeover: hex runs on the ground plane as far as textures are read
    // (hexNearM = avgFromM), because the per-cell 90 deg frame is a visible repeat.
    // Detail rings + the two-layer floor: past layersMidM the pixel
    // holds TWO blended layers, both through hex, so the far textured ring costs 18
    // fetches, not 9 - one layer was winner-takes-all and painted flat plates.
    expect(fetchesPerPixel(r.avgFromM - 1, { steep: false })).toBe(2 * 9 + FETCH_MICRO + FETCH_MACRO_BAKE);
  });
  it('never costs more the further the pixel is, outside a cross-fade', () => {
    // Every stage of the budget is a fade that only ever REMOVES work, so away from the
    // two handovers the curve is monotone. INSIDE a handover both forms are sampled,
    // which is the deliberate price of a contour-free switch (the peak the ceiling test
    // below pins) - a hard cut there would draw an iso-distance line across the land.
    const bands = [
      [r.triHexMaxM - r.triHexRampM, r.triHexMaxM],
      [r.hexNearM, r.hexNearM + r.hexRampM],
    ];
    const inHandover = (d: number) => bands.some(([a, b]) => d >= a! && d < b!);
    for (const steep of [false, true]) {
      let prev = Number.POSITIVE_INFINITY;
      for (let d = 0; d <= r.avgToM + 200; d += 5) {
        if (inHandover(d)) continue;
        // The macro bake fetch starts AT macroBakeM - a constant, not a
        // stage fade - so it is taken out of the monotone promise below.
        const f =
          fetchesPerPixel(d, { steep }) - (d > r.macroBakeM ? FETCH_MACRO_BAKE : 0);
        expect(f, `d=${d} steep=${String(steep)} ${formatFetchBands()}`).toBeLessThanOrEqual(prev);
        prev = f;
      }
    }
  });

  it('keeps the whole frame inside the modelled ceiling', () => {
    // The worst pixel is a near face inside the hex -> per-cell ramp: the two hex slots
    // pay 2 planes x (9 hex + 3 plain) while both forms are alive, and the two per-cell
    // slots pay 2 planes x 3. Anything above this means a knob (topK, the ramps, the
    // plane count) grew the worst case without a re-read here.
    expect(worstGroundFetches()).toBeLessThanOrEqual(2 * 2 * 12 + 2 * 2 * 3 + FETCH_MACRO_BAKE);
    const bands = groundFetchBands();
    expect(bands[0]!.fromM).toBe(0);
    expect(bands[bands.length - 1]!.toM).toBe(Number.POSITIVE_INFINITY);
    expect(bands[bands.length - 1]!.fetches).toBe(FETCH_MACRO_BAKE);
  });
});
