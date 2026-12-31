/* daisyDiscPaint.ts - the live daisy's DISC albedo (forb/headDiscPaint.glsl)
 * painted into the PT flower atlas panel 3 for the cheap oxeye dome. Moved out of
 * nearHeadUnit.ts (a builder, not a painter); called from flowerPanels.ts in the
 * PT worker. Pure CPU, no three import. */
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import { hash12 } from '../../render/veg/nearHeadUnit';

/** headDiscPaint.glsl nearestFloret(): the spiral-arm search for the closest
 * Vogel floret (golden angle 2.3999632) to the disc point (xr, yr). */
function nearestFloret(xr: number, yr: number, rr: number, kArea: number, cell: number):
  { bestD: number; kBest: number } {
  const th = Math.atan2(yr, xr);
  const m0 = Math.floor((2.3999632 * rr * rr * kArea - th) / (2 * Math.PI));
  const wmax = Math.min(26, Math.floor(26 * rr) + 2);
  let bestD = 1e9, kBest = 0;
  for (let j = 0; j <= wmax; j++) {
    for (let sgn = 0; sgn < 2; sgn++) {
      const m = m0 + j - 2 * (sgn * j);
      const k = Math.floor((th + 2 * Math.PI * m) / 2.3999632 + 0.5);
      if (k < 0) continue;
      const sq = Math.sqrt(k) * cell;
      const fx = sq * Math.cos(k * 2.3999632), fy = sq * Math.sin(k * 2.3999632);
      const dd = (xr - fx) * (xr - fx) + (yr - fy) * (yr - fy);
      if (dd < bestD) { bestD = dd; kBest = k; }
    }
  }
  return { bestD, kBest };
}

/** The painted disc's mean pinned to discFarMean, then the leaf-material gain. */
function pinDiscMean(data: Uint8Array, w: number, h: number, x0: number, x1: number,
  y0: number, y1: number, u0: number, u1: number, srgb: (v: number) => number): void {
  const c = NEAR_HEAD_V1;
  // Global (not per-pixel) rescale to uNearDiscMean's luminance: keeps the
  // floret/gap contrast while pinning the cap's mean gold like headDiscPaint.
  const lin = (v: number): number => {
    const x = v / 255
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
  }
  const m = c.discFarMean
  const meanL = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]
  let sumLinL = 0, inside = 0
  for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
    const rr = Math.hypot(((px + 0.5) / w - u0) / (u1 - u0) * 2 - 1, ((py + 0.5) / h - u0) / (u1 - u0) * 2 - 1)
    if (rr > 1.02) continue
    const idx = (py * w + px) * 4
    sumLinL += 0.2126 * lin(data[idx]!) + 0.7152 * lin(data[idx + 1]!) + 0.0722 * lin(data[idx + 2]!)
    inside++
  }
  const k = Math.min(4, Math.max(0.1, meanL / Math.max(1e-4, sumLinL / Math.max(1, inside))))
  // Second pass: mean linear colour after the luminance rescale, then keep a
  // subtle share of the bead pattern (the live cap's grain fades to flat mean
  // at this scale: p10-p90 is only ~10 % of the mean) and lift the dome to the
  // live daisy's pale gold under the leaf material's lighting (the material
  // doubles albedo; the live shader's dome lands at sRGB ~245,212,110).
  const GAIN = [1.61, 1.23, 1.04]
  const CONTRAST = 0.56
  let mr = 0, mg = 0, mb = 0
  for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
    const rr = Math.hypot(((px + 0.5) / w - u0) / (u1 - u0) * 2 - 1, ((py + 0.5) / h - u0) / (u1 - u0) * 2 - 1)
    if (rr > 1.02) continue
    const idx = (py * w + px) * 4
    mr += lin(data[idx]!) * k; mg += lin(data[idx + 1]!) * k; mb += lin(data[idx + 2]!) * k
  }
  const nIn = Math.max(1, inside)
  mr /= nIn; mg /= nIn; mb /= nIn
  for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
    const idx = (py * w + px) * 4
    const dr = lin(data[idx]!) * k, dg = lin(data[idx + 1]!) * k, db = lin(data[idx + 2]!) * k
    const r = (mr + (dr - mr) * CONTRAST) * GAIN[0]!
    const g = (mg + (dg - mg) * CONTRAST) * GAIN[1]!
    const b = (mb + (db - mb) * CONTRAST) * GAIN[2]!
    data[idx] = srgb(r); data[idx + 1] = srgb(g); data[idx + 2] = srgb(b)
  }
}

/** Paint the live daisy's DISC ALBEDO (forb/headDiscPaint.glsl: phyllotaxis
 * floret bullets, gap/top gold, AO seams, dome base ring) into the flower atlas
 * panel-3 UV rectangle that surfaces.js headMesh samples on the dome. Pure CPU:
 * lets the cheap oxeye dome carry the same floret grain as our near daisy without
 * adding geometry or a new material. Colours are NEAR_HEAD_V1's own. */
export function paintNearHeadDiscAlbedo(data: Uint8Array, w: number, h: number): void {
  const c = NEAR_HEAD_V1;
  const u0 = 0.5 + 0.25 * (1 + 0.055 + 0.89 * 0), u1 = 0.5 + 0.25 * (1 + 0.055 + 0.89 * 1);
  const x0 = Math.max(0, Math.floor(u0 * w)), x1 = Math.min(w, Math.ceil(u1 * w));
  const y0 = Math.max(0, Math.floor(u0 * h)), y1 = Math.min(h, Math.ceil(u1 * h));
  const K = Math.PI * c.discFloretsAcross * c.discFloretsAcross * 0.25;
  const cell = 1 / Math.sqrt(K);
  const pitch = 2 * cell;
  const sstep = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const srgb = (v: number): number => {
    const x = Math.min(1, Math.max(0, v));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
  };
  const top = c.bulletTop, gap = c.bulletGap, relief = c.bulletRelief;
  for (let py = y0; py < y1; py++) {
    const va = ((py + 0.5) / h - u0) / (u1 - u0);
    const yr = 2 * va - 1;
    for (let px = x0; px < x1; px++) {
      const ua = ((px + 0.5) / w - u0) / (u1 - u0);
      const xr = 2 * ua - 1;
      const rr = Math.hypot(xr, yr);
      let r: number, g: number, b: number;
      if (rr > 1.02) {
        r = top[0] * 0.75; g = top[1] * 0.75; b = top[2] * 0.75;
      } else {
        const { bestD, kBest } = nearestFloret(xr, yr, rr, K, cell);
        const dist = Math.sqrt(bestD);
        const cellK = 0.8 + 0.45 * hash12(kBest, 41);
        const aa = 0.012;
        const bead = 1 - sstep(pitch * 0.44 * cellK, pitch * 0.46 * cellK + aa, dist);
        const cellF = Math.min(dist / (pitch * 0.5), 1);
        const rim = sstep(0.94, 1.0, rr);
        const gapR = mix(gap[0], top[0] * 0.85, rim);
        const gapG = mix(gap[1], top[1] * 0.85, rim);
        const gapB = mix(gap[2], top[2] * 0.85, rim);
        const ao = mix(1, relief[2], sstep(0.5, 1, cellF));
        const jit = 1 + (hash12(kBest, 7) - 0.5) * 0.32;
        const hue = hash12(kBest, 23);
        let cr = mix(gapR, top[0], bead) * ao * jit;
        let cg = mix(gapG, top[1], bead) * ao * jit;
        let cb = mix(gapB, top[2], bead) * ao * jit;
        cr *= mix(1.0, 0.93, hue); cg *= mix(0.93, 1.0, hue); cb *= mix(0.8, 1.08, hue);
        // centre closed buds: tighter, slightly greener gold (headDiscPaint)
        const ctr = sstep(0.12, 0.5, rr);
        cr *= mix(0.9, 1, ctr); cg *= mix(0.94, 1, ctr); cb *= mix(0.68, 1, ctr);
        // occluded base ring under the rays
        const base = sstep(1 - c.domeBaseReach, 1, rr);
        const bk = mix(1, c.domeBaseDark, base);
        cr *= bk; cg *= bk; cb *= bk;
        r = cr; g = cg; b = cb;
      }
      const idx = (py * w + px) * 4;
      data[idx] = srgb(r); data[idx + 1] = srgb(g); data[idx + 2] = srgb(b); data[idx + 3] = 255;
    }
  }
  pinDiscMean(data, w, h, x0, x1, y0, y1, u0, u1, srgb);
}
