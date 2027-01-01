/* scatter.test.ts - the PV-a placement rules, pinned on synthetic ground.
 * What must never break: (1) a cell's records depend on (seed, ix, iz) alone,
 * (2) a flat meadow grows no rocks and open scree does, (3) nothing spawns on the beach
 * or on a cliff face, (4) the 13-float record holds what the vertex
 * shader assumes about it, including the planted base (cut channels minus the
 * sink). Most probes are planes and ramps: the gate is about the RULES, and a
 * real landscape can hide a broken rule behind a lucky height. One test runs the
 * real procedural field anyway, because "no rock in the sea, none floating" is a
 * claim about the ground we actually draw; the veg_walk / veg_slope shots carry
 * the visual half of the check. */
import { soilAt } from '../groundSoil';
import { describe, expect, it } from 'vitest';
import { SCATTER_V1 } from '../../config/scatter';
import { WATER_V1 } from '../../config/water';
import { createHeightField } from '../height/createField';
import { MaterialFields } from '../materials/fields';
import {
  I_COS,
  I_H_FULL,
  I_H_LOW,
  I_H_MID,
  I_MODEL,
  I_SCALE,
  I_SIN,
  I_TILT_X,
  I_TILT_Z,
  I_TINT,
  I_X,
  I_Z,
  INSTANCE_STRIDE,
  keepsInstance,
  type CellScatter,
  type ModelSize,
  type ScatterProbe
} from './scatter';
import { createRockScatter } from './flora';

/** Mid dry open ground: enough moisture for the rules to have an opinion, no
 * canopy, so the slope band decides which layer wins. */
const OPEN_FIELDS = { moistureAt: () => 0.5, forestAt: () => 0 };

/** Rock sizes for `n` models: distinct height AND width across, so a test can
 * tell which model a record picked from the sink it carries. */
const sizes = (n: number): ModelSize[] =>
  Array.from({ length: n }, (_, i) => ({ heightM: 1 + 0.25 * i, acrossM: 2 + 0.5 * i }));

const rocks = (seed: number, models: number, probe: ScatterProbe) =>
  createRockScatter(seed, models, sizes(models), probe);

function probe(height: ScatterProbe['height'], seaLevelM = 0): ScatterProbe {
  return { height, fields: OPEN_FIELDS, seaLevelM };
}

/** A level bench at `y`. The three cut channels differ by a metre each so a
 * test can see whether a record stores them in order. */
function plane(y: number): ScatterProbe['height'] {
  return {
    heightAt: () => y,
    cutsAt: (_x, _z, out, o = 0) => {
      out[o] = y;
      out[o + 1] = y - 1;
      out[o + 2] = y - 2;
    }
  };
}

/** A plane tilted `deg` degrees, rising along +X, through (0, 0, base); the cut
 * channels step by a metre like `plane`. */
function ramp(deg: number, base = 20): ScatterProbe['height'] {
  const k = Math.tan((deg * Math.PI) / 180);
  const h = (x: number) => base + x * k;
  return {
    heightAt: (x) => h(x),
    cutsAt: (x, _z, out, o = 0) => {
      const y = h(x);
      out[o] = y;
      out[o + 1] = y - 1;
      out[o + 2] = y - 2;
    }
  };
}

/** Cells [0, n) x [0, n) into one buffer. */
function generate(scatter: CellScatter, n: number): Float32Array {
  const cap = n * n * SCATTER_V1.rock.maxPerCell * INSTANCE_STRIDE;
  const out = new Float32Array(cap);
  let w = 0;
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) w += scatter.generateCell(ix, iz, out, w) * INSTANCE_STRIDE;
  }
  return out.subarray(0, w);
}

describe('rock scatter', () => {
  it('comes from the seed and the cell coordinates alone', () => {
    // scree, because the meadow gate correctly makes a flat plane empty - and
    // an empty buffer proves nothing about the stream.
    const a = rocks(7, 32, probe(ramp(26)));
    const b = rocks(7, 32, probe(ramp(26)));
    const other = rocks(8, 32, probe(ramp(26)));
    const ra = generate(a, 5);
    expect(ra.length).toBeGreaterThan(0);
    expect(Array.from(generate(b, 5))).toEqual(Array.from(ra));
    expect(Array.from(generate(other, 5))).not.toEqual(Array.from(ra));
  });

  it('lays stones on a flat meadow only where its soil is open, and plenty on open scree', () => {
    const flat = rocks(7, 32, probe(plane(20)));
    const scree = rocks(7, 32, probe(ramp(30)));
    const fields = probe(plane(20)).fields;
    let open = 0;
    for (let i = 0; i < 400; i++) {
      const x = i * 3.7, z = i * -2.3;
      const soil = soilAt(x, z, fields.moistureAt(x, z));
      if (soil === 0) expect(flat.densityAt(x, z)).toBeLessThan(0.01);
      else open++;
    }
    expect(open).toBeGreaterThan(0);
    expect(scree.densityAt(24, -18)).toBeGreaterThan(0);
    expect(generate(scree, 8).length).toBeGreaterThan(0);
  });

  it('ramps with the slope instead of switching on at one angle', () => {
    const gentle = rocks(7, 32, probe(ramp(4)));
    const mid = rocks(7, 32, probe(ramp(20)));
    const steep = rocks(7, 32, probe(ramp(28)));
    expect(gentle.densityAt(12, 5)).toBeLessThan(mid.densityAt(12, 5));
    expect(mid.densityAt(12, 5)).toBeLessThan(steep.densityAt(12, 5));
    expect(rocks(7, 32, probe(ramp(34))).densityAt(12, 5)).toBeLessThan(steep.densityAt(12, 5));
    expect(rocks(7, 32, probe(ramp(42))).densityAt(12, 5)).toBe(0); // loose stone slides off
  });

  it('leaves the sea floor and the cliff face bare', () => {
    const submerged = rocks(7, 32, probe(plane(-3), 0));
    const cliff = rocks(7, 32, probe(ramp(75)));
    expect(generate(submerged, 6).length).toBe(0);
    expect(cliff.densityAt(30, 30)).toBe(0);
    expect(generate(cliff, 6).length).toBe(0);
  });

  it('ends the rock field at the shore ramp, not at the waterline (R1d)', () => {
    // The rule is a RAMP now, so both ends need pinning: sand stays sand for a couple
    // of metres above the water, and the field is back within a few metres. A flat
    // plane cannot test this - the meadow gate empties it on the slope alone, which is
    // why the old `plane(0.2)` assertion proved nothing.
    const sh = WATER_V1.shore;
    const shoreBench = rocks(7, 32, probe(ramp(26, 0), 0)); // rises out of the water
    expect(shoreBench.densityAt(0, 5)).toBe(0); // hAbove 0: the beach
    expect(shoreBench.densityAt(sh.vegFootM, 5)).toBeLessThan(shoreBench.densityAt(40, 5));
    expect(shoreBench.densityAt(40, 5)).toBeGreaterThan(0); // ~19 m up: inland
  });

  it('plants the base below the cut height by a fraction of the rock', () => {
    const cfg = SCATTER_V1.rock;
    const h = ramp(32);
    const rec = generate(rocks(11, 4, probe(h)), 8);
    expect(rec.length).toBeGreaterThan(0);
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) {
      const sink =
        cfg.sinkFrac * sizes(4)[rec[o + I_MODEL]!]!.heightM * rec[o + I_SCALE]!;
      const y = h.heightAt(rec[o + I_X]!, rec[o + I_Z]!);
      // the channels stay in order (full > mid > low) and all three carry the
      // same sink, which is what lets the shader blend them and then stop
      expect(rec[o + I_H_FULL]! - rec[o + I_H_MID]!).toBeCloseTo(1, 4);
      expect(rec[o + I_H_MID]! - rec[o + I_H_LOW]!).toBeCloseTo(1, 4);
      // at least its share, at most 0.35 of its height more where the lean leaves the
      // downhill edge hanging
      const extra = 0.35 * sizes(4)[rec[o + I_MODEL]!]!.heightM * rec[o + I_SCALE]!;
      expect(rec[o + I_H_FULL]).toBeLessThanOrEqual(y - sink + 0.01);
      expect(rec[o + I_H_FULL]).toBeGreaterThanOrEqual(y - sink - extra - 0.01);
      expect(rec[o + I_H_FULL]).toBeLessThan(y); // never planted on top of the ground
    }
  });

  it('writes a record the vertex shader can rotate, sink and bucket', () => {
    const cfg = SCATTER_V1.rock;
    const rec = generate(rocks(11, 4, probe(ramp(32))), 8);
    expect(rec.length % INSTANCE_STRIDE).toBe(0);
    const tiltMax = (cfg.tiltMaxDeg * Math.PI) / 180;
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) {
      for (let k = 0; k < INSTANCE_STRIDE; k++) expect(Number.isFinite(rec[o + k])).toBe(true);
      // inside its own cell
      expect(rec[o + I_X]! / cfg.cellM).toBeGreaterThanOrEqual(0);
      expect(rec[o + I_X]! / cfg.cellM).toBeLessThan(8);
      expect(rec[o + I_Z]! / cfg.cellM).toBeGreaterThanOrEqual(0);
      // yaw is a rotation, the lean is bounded, scale and tint are in range
      // (tolerances are Float32: the record is stored at render precision)
      expect(Math.hypot(rec[o + I_COS]!, rec[o + I_SIN]!)).toBeCloseTo(1, 5);
      expect(Math.hypot(rec[o + I_TILT_X]!, rec[o + I_TILT_Z]!)).toBeLessThanOrEqual(
        tiltMax + 1e-6
      );
      const model = rec[o + I_MODEL]!;
      const across = sizes(4)[model]!.acrossM;
      // The drawn range, widened only where the crumb floor has to lift it.
      const scaleMax = Math.max(cfg.scaleMax, cfg.minAcrossM / across);
      expect(rec[o + I_SCALE]).toBeGreaterThanOrEqual(cfg.scaleMin);
      expect(rec[o + I_SCALE]).toBeLessThanOrEqual(scaleMax);
      // PV-a2: the physical promise - no instance is a speck.
      expect(rec[o + I_SCALE]! * across).toBeGreaterThanOrEqual(cfg.minAcrossM);
      expect(rec[o + I_TINT]).toBeGreaterThanOrEqual(cfg.tintMin);
      expect(rec[o + I_TINT]).toBeLessThanOrEqual(cfg.tintMin + cfg.tintSpan);
      expect(rec[o + I_MODEL]).toBeGreaterThanOrEqual(0);
      expect(rec[o + I_MODEL]).toBeLessThan(4);
      expect(Number.isInteger(rec[o + I_MODEL]!)).toBe(true);
    }
    // every model gets used once the sample is big enough
    const used = new Set<number>();
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) used.add(rec[o + I_MODEL]!);
    expect(used.size).toBe(4);
  });

  it('biases the size distribution toward small rocks', () => {
    const cfg = SCATTER_V1.rock;
    const rec = generate(rocks(5, 8, probe(ramp(34))), 10);
    const scales: number[] = [];
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) scales.push(rec[o + I_SCALE]!);
    expect(scales.length).toBeGreaterThan(20);
    const mean = scales.reduce((s, v) => s + v, 0) / scales.length;
    expect(mean).toBeLessThan((cfg.scaleMin + cfg.scaleMax) / 2);
    expect(Math.max(...scales)).toBeGreaterThan(cfg.scaleMin + 0.5 * (cfg.scaleMax - cfg.scaleMin));
  });

  it('never packs a rock narrower than the crumb floor', () => {
    const cfg = SCATTER_V1.rock;
    // A 10 cm model: `scaleMin` alone would put most instances at 3.5 cm across,
    // which reads as dirt noise rather than as a stone (). The
    // floor must lift the drawn scale without moving the rock.
    const tiny = createRockScatter(7, 1, [{ heightM: 0.05, acrossM: 0.1 }], probe(ramp(34)));
    const rec = generate(tiny, 12);
    expect(rec.length).toBeGreaterThan(0);
    for (let o = 0; o < rec.length; o += INSTANCE_STRIDE) {
      expect(rec[o + I_SCALE]! * 0.1).toBeGreaterThanOrEqual(cfg.minAcrossM);
    }
  });

  it('draws crumbs near and drops them only past the cutoff', () => {
    const cfg = SCATTER_V1.rock;
    const cut = cfg.crumbCutoffM;
    // A metre inside the cutoff even a 5 cm chip is drawn: near the camera it is
    // a pebble, and pebbles are what sells the close-up.
    expect(keepsInstance(cut - 1, 0, 0, 0, 0.05, cfg)).toBe(true);
    // A metre outside, the chip goes and a real stone stays.
    expect(keepsInstance(cut + 1, 0, 0, 0, cfg.crumbAcrossM - 0.05, cfg)).toBe(false);
    expect(keepsInstance(cut + 1, 0, 0, 0, cfg.crumbAcrossM * 4, cfg)).toBe(true);
    // The knob off is the rule off: nothing is ever dropped for size.
    expect(keepsInstance(1e6, 0, 0, 0, 0.01, { ...cfg, crumbCutoffM: 0 })).toBe(true);
  });

  it('keeps the cluster mask inside its declared band', () => {
    const cfg = SCATTER_V1.rock;
    const s = rocks(3, 8, probe(ramp(30)));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 400; i++) {
      const m = s.clusterMask(i * 13.7, i * -29.3);
      lo = Math.min(lo, m);
      hi = Math.max(hi, m);
      expect(m).toBeGreaterThanOrEqual(cfg.clusterFloor);
      expect(m).toBeLessThanOrEqual(cfg.clusterFloor + cfg.clusterGain);
    }
    expect(hi - lo).toBeGreaterThan(0.2); // it actually varies, not a constant
  });

  it('sits on the real ground: never in the sea, never above the surface', () => {
    const cfg = SCATTER_V1.rock;
    const height = createHeightField(7);
    const s = rocks(7, 32, { height, fields: new MaterialFields(7, height), seaLevelM: 0 });
    // The 8x8-cell block around the veg_slope shot pose (-4000, -4250): open
    // scree, so an empty block here would mean the rules broke, not luck.
    const out = new Float32Array(64 * cfg.maxPerCell * INSTANCE_STRIDE);
    let w = 0;
    for (let iz = -536; iz < -528; iz++) {
      for (let ix = -504; ix < -496; ix++) {
        w += s.generateCell(ix, iz, out, w) * INSTANCE_STRIDE;
      }
    }
    expect(w / INSTANCE_STRIDE).toBeGreaterThan(0);
    const maxSink =
      (cfg.sinkFrac + 0.35) * Math.max(...sizes(32).map((s) => s.heightM)) * cfg.scaleMax;
    for (let o = 0; o < w; o += INSTANCE_STRIDE) {
      const x = out[o + I_X]!;
      const z = out[o + I_Z]!;
      const y = height.heightAt(x, z);
      expect(out[o + I_H_FULL]!).toBeGreaterThan(0); // dry ground only
      expect(out[o + I_H_FULL]!).toBeLessThanOrEqual(y + 1e-4); // never floats
      expect(out[o + I_H_FULL]!).toBeGreaterThanOrEqual(y - maxSink - 0.5); // never buried
    }
  });
});
