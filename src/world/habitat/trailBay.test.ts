import { describe, expect, it } from 'vitest';
import {
  hash12, trailBayAt, trailBayRadiusAtM, trailBayRadiusM, trailWave1, type TrailBayConfig
} from './trailBay';

/** A GLSL mirror written from `shaders/lib/trailBay.glsl` + `lib/hash.glsl` with BigInt
 * uint32 arithmetic - deliberately NOT the implementation under test, which uses
 * `Math.imul` and `>>>`. If either transcription drifts (a constant, an operation order,
 * a dropped octave, a bank seed), these 100 sample points stop agreeing. That matters
 * because the CPU answer drives the sward kill and the forb gate, while the GLSL answer
 * draws the border: the two must be the SAME curve or the strip paints dirt onto standing
 * grass (planner 13:32, F3f step 2). */
const MASK = (1n << 32n) - 1n;

function glslHash12(x: number, y: number): number {
  const cx = BigInt(Math.floor(x) & 0xffff);
  const cy = BigInt(Math.floor(y) & 0xffff);
  const mul = (a: bigint, k: bigint): bigint => (a * k) & MASK;
  // hash12 is hash22(p).x, so only the x branch of hashMix is transcribed.
  let xh = (mul(cx, 1664525n) + 1013904223n + mul(cy, 31n)) & MASK;
  xh ^= xh >> 16n;
  xh = mul(xh, 0x7feb352dn);
  xh ^= xh >> 15n;
  xh = mul(xh, 0x846ca68bn);
  xh ^= xh >> 16n;
  return Number(xh) / 4294967295;
}

function glslWave1(u: number): number {
  const a = Math.floor(u);
  const f = u - a;
  const t = f * f * (3 - 2 * f);
  const n0 = glslHash12(a, 0);
  const n1 = glslHash12(a + 1, 0);
  const v = n0 + (n1 - n0) * t;
  return v + v - 1;
}

function glslBay1(alongM: number, side: number, cfg: TrailBayConfig): number {
  const a = (alongM + side * cfg.seedM) / Math.max(cfg.wavelengthM, 1e-3);
  const n = glslWave1(a) + 0.5 * glslWave1(a * cfg.oct2Ratio);
  const amp = cfg.ampMinFrac + (1 - cfg.ampMinFrac) * (0.5 + 0.5 * glslWave1(alongM / Math.max(cfg.ampScaleM, 1e-3)));
  const b = cfg.bayM * n * amp * 0.5;
  // F3g (planner 13:51): GLSL writes `b * mix(k, 1.0, step(0.0, b))` - the inward half of
  // the border's wander keeps only `narrowK` of itself so a bay cannot starve the path.
  return b * (b >= 0 ? 1 : cfg.narrowK);
}

const CFG: TrailBayConfig = {
  wavelengthM: 6,
  bayM: 0.6,
  seedM: 23,
  oct2Ratio: 2.31,
  ampScaleM: 6,
  ampMinFrac: 0.35,
  narrowK: 0.3,
};

describe('trailBay - the CPU twin of the border noise', () => {
  const points: number[] = [];
  for (let i = 0; i < 100; i += 1) points.push(-20 + (i * 200) / 99);

  it('agrees with the GLSL transcription at 100 sample points, both banks', () => {
    for (const along of points) {
      for (const side of [1, -1]) {
        expect(trailBayRadiusM(along, side, CFG)).toBeCloseTo(glslBay1(along, side, CFG), 12);
      }
    }
  });

  it('gives the CPU corridor the SAME radius as the GLSL border at 100 points (F3m)', () => {
    // F3m: `trailBayRadiusAtM` used to clamp the inward half to 0, so the CPU scatter killed
    // on a corridor the GPU border did not have. This pins the two to one number: the radius
    // the CPU kill answers from equals the transcribed GLSL border, both banks, max diff 0.
    const shape = { points: [-5, 0, 5, 0] as const, bay: CFG };
    let worst = 0;
    for (const along of points) {
      for (const side of [1, -1]) {
        const t = Math.min(1, Math.max(0, (along + 5) / 10));
        const z = side * 0.9;
        // GLSL judges the bay by the along distance WITHIN the segment, t * length.
        const d = Math.abs(trailBayRadiusAtM(shape, along, z, 0, t) - glslBay1(t * 10, side, CFG));
        worst = Math.max(worst, d);
      }
    }
    expect(worst).toBeLessThanOrEqual(1e-9);
  });

  it('answers the SAME bank as the shader at 100 points, three segments (F3o)', () => {
    // The planner's F3o question: does the CPU pick the bank the shader picks? The shader
    // decides with `dot(xz - q, perp) >= 0`, q being the CLOSEST point on the segment and
    // perp = (-e.y, e.x) / len. The CPU decides with the cross product about the segment
    // START. Those are different expressions - they agree only because q - a is parallel to
    // e - so the agreement is pinned here, on a three-segment path where the cumulative
    // `along` also has to match. 50 samples on each side.
    const pts = [-30, 0, -10, 6, 12, 6, 34, 0] as const;
    const shape = { points: pts, bay: CFG };
    let worst = 0;
    for (let i = 0; i < 50; i += 1) {
      for (const side of [1, -1]) {
        const x = -34 + (i * 68) / 49;
        const z = side * (0.4 + (i % 7) * 0.35);
        let run = 0;
        for (let k = 0; k + 3 < pts.length; k += 2) {
          const ax = pts[k]!;
          const az = pts[k + 1]!;
          const ex = pts[k + 2]! - ax;
          const ez = pts[k + 3]! - az;
          const len = Math.hypot(ex, ez);
          const l2 = ex * ex + ez * ez;
          const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
          const qx = ax + ex * t;
          const qz = az + ez * t;
          const d = Math.hypot(qx - x, qz - z);
          if (d > 2.4) {
            run += len;
            continue;
          }
          // The shader's own test, transcribed.
          const glslSide = ((x - qx) * -ez + (z - qz) * ex) / len >= 0 ? 1 : -1;
          const want = trailBayRadiusM(run + len * t, glslSide, CFG);
          worst = Math.max(worst, Math.abs(trailBayRadiusAtM(shape, x, z, k / 2, t) - want));
          run += len;
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(1e-12);
  });

  it('mirrors the shared integer hash and the along noise', () => {
    for (const along of points) {
      expect(hash12(along, 0)).toBeCloseTo(glslHash12(along, 0), 12);
      expect(trailWave1(along / CFG.wavelengthM)).toBeCloseTo(glslWave1(along / CFG.wavelengthM), 12);
    }
  });

  it('stays inside -1..1 so the border never leaves the width the shape believes', () => {
    for (const along of points) {
      for (const side of [1, -1]) {
        expect(Math.abs(trailBayAt(along, side, CFG))).toBeLessThanOrEqual(1);
      }
    }
  });

  it('draws a DIFFERENT curve on each bank, and no repeating scallop along the path', () => {
    let differ = 0;
    for (const along of points) {
      if (Math.abs(trailBayAt(along, 1, CFG) - trailBayAt(along, -1, CFG)) > 1e-6) differ += 1;
    }
    expect(differ).toBe(points.length);
    // The periodic wave repeated its shape every wavelength; the sum of two
    // incommensurate octaves must not: compare a stretch with itself shifted by 6 m.
    let repeat = 0;
    for (const along of points) {
      if (Math.abs(trailBayAt(along, 1, CFG) - trailBayAt(along + CFG.wavelengthM, 1, CFG)) < 1e-6) repeat += 1;
    }
    expect(repeat).toBeLessThan(points.length / 10);
  });
});

/** the raw symmetric wander, so the F3g cases can name the sign before the scaling */
function trailBayRawM(alongM: number, side: number, cfg: TrailBayConfig): number {
  const a = (alongM + side * cfg.seedM) / Math.max(cfg.wavelengthM, 1e-3);
  const n = trailWave1(a) + 0.5 * trailWave1(a * cfg.oct2Ratio);
  const amp = cfg.ampMinFrac + (1 - cfg.ampMinFrac) * (0.5 + 0.5 * trailWave1(alongM / Math.max(cfg.ampScaleM, 1e-3)));
  return cfg.bayM * n * amp * 0.5;
}

describe('trailBay - the asymmetric border (F3g, planner 13:51)', () => {
  it('keeps the full outward wander and only narrowK of the inward one', () => {
    let out = 0;
    let inw = 0;
    for (let i = 0; i < 400; i += 1) {
      const along = (i * 7.3) % 260;
      for (const side of [1, -1]) {
        const full = trailBayRawM(along, side, CFG);
        const r = trailBayRadiusM(along, side, CFG);
        if (full > 0) {
          out += 1;
          expect(Math.abs(r - full)).toBeLessThan(1e-9);
        } else {
          inw += 1;
          expect(Math.abs(r - full * CFG.narrowK)).toBeLessThan(1e-9);
        }
      }
    }
    expect(out).toBeGreaterThan(0);
    expect(inw).toBeGreaterThan(0);
  });

  it('is continuous where the two branches meet at zero wander', () => {
    const eps = 1e-6;
    let near = 0;
    for (let i = 0; i < 400; i += 1) {
      const along = (i * 3.7) % 260;
      for (const side of [1, -1]) {
        if (Math.abs(trailBayRawM(along, side, CFG)) < 0.02) {
          near += 1;
          expect(Math.abs(trailBayRadiusM(along + eps, side, CFG) - trailBayRadiusM(along - eps, side, CFG))).toBeLessThan(1e-3);
        }
      }
    }
    expect(near).toBeGreaterThan(0);
  });

  it('never pulls a border in by more than narrowK of the widest outward wander', () => {
    const samples: { along: number; side: number }[] = [];
    let widest = 0;
    for (let i = 0; i < 400; i += 1) {
      for (const side of [1, -1]) {
        const along = (i * 1.9) % 260;
        samples.push({ along, side });
        widest = Math.max(widest, Math.abs(trailBayRawM(along, side, CFG)));
      }
    }
    for (const s of samples) {
      expect(trailBayRadiusM(s.along, s.side, CFG)).toBeGreaterThanOrEqual(-widest * CFG.narrowK);
    }
  });
});
