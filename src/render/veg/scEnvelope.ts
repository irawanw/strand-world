/* scEnvelope.ts - the crown envelope and the attractor cloud inside it (OAK2 SC1/SC2).
 *
 * The SHAPE of a tree lives here, not in the growth loop: an ellipsoid-cap dome (widest at
 * `widestFrac` of the height, closing round above, tapering to the trunk split below) plus the
 * seeded attractor cloud the branches grow toward - a SHELL (ref10's twigs ride the outside, the
 * middle stays see-through) with a ragged edge band (a share of points sit past the wall, so the
 * silhouette edge is twig fans and not a hard ball).
 *
 * PURE and worker-safe: no three.js, no Date, no Math.random. Same row + seed in, same cloud out.
 * How to change safely: `spaceColonize.test.ts` pins the dome (widest band, topTaper, baseTaper)
 * and the shell; `tools/oak_sc_probe.mjs` prints the same numbers for the planner.
 * How to change safely: the tests above are the gate; the probe is the report.
 */
import { rand, hashString } from '../../core/rng';
import type { OakSC } from '../../config/oakSC';

export const TAG = 'sc.v1';

/** Crown envelope: an ELLIPSOID CAP (SC1c). Half-width w(y) = Wmax*sqrt(1 - ((y-yW)/span)^2), yW the
 * widest band and `span` the run to the end of the crown on THAT side, so the silhouette is a dome:
 * a ROUND peak (topSpanFrac 1.0 closes exactly at heightM) and shoulders that close toward the trunk
 * split, instead of SC1b's straight sides and flat ceiling (a beta curve floored at a base width is a
 * lampshade). Zero outside the crown. */
export function envelopeHalfWidth(y: number, o: OakSC): number {
  const y0 = o.splitFrac * o.heightM, yW = o.widestFrac * o.heightM;
  if (y <= y0 || y >= o.heightM || yW <= y0) return 0;
  const yB = y0 + 0.1 * (o.heightM - y0); // the height `baseTaper` is defined at
  const bottom = (yW - yB) / Math.sqrt(Math.max(1e-6, 1 - o.baseTaper * o.baseTaper));
  const span = y < yW ? bottom : (o.heightM - yW) * o.topSpanFrac;
  const t = (y - yW) / Math.max(1e-6, span);
  const k = 1 - t * t;
  return k <= 0 ? 0 : o.widthRatio * o.heightM * 0.5 * Math.sqrt(k);
}

/** SC1b: the crown is a SHELL. Points are uniform in the local disc (r = half*sqrt(u), which is
 * what makes it area-uniform) and then kept only if they fall in the band they were asked for -
 * `shellShare` of them in the OUTER `shellFrac` of the radius, the rest anywhere inside it. ref10's
 * twigs ride the outside with a see-through middle; the uniform cloud SC1 shipped grew a broom. */
export function sampleAttractors(o: OakSC): Float32Array {
  const seed = (hashString(TAG) ^ Math.imul(o.seed, 2654435761)) >>> 0;
  const y0 = o.splitFrac * o.heightM;
  const out: number[] = [];
  for (let i = 0; out.length < o.attractors * 3 && i < o.attractors * 120; i++) {
    const y = y0 + rand(seed, i, 13) * (o.heightM - y0);
    const hw = envelopeHalfWidth(y, o);
    if (hw <= 0) continue;
    const edge = rand(seed, i, 17) < o.edgeShare && hw > o.wallFrac * o.heightM; // SC2: the ragged silhouette edge
    const band = edge
      ? 1 + (o.edgeOutM / hw) * Math.sqrt(rand(seed, i, 16)) // r = hw + up to edgeOutM past the wall
      : Math.sqrt(rand(seed, i, 16)); // 0 = on the axis, 1 = on the envelope wall
    if (!edge && (rand(seed, i, 15) < o.shellShare ? band < 1 - o.shellFrac : band >= 1 - o.shellFrac)) continue;
    const ang = rand(seed, i, 14) * Math.PI * 2;
    out.push(Math.cos(ang) * band * hw, y, Math.sin(ang) * band * hw);
  }
  return new Float32Array(out);
}

/** Mutable growth state, in one object so the step functions stay small and readable. */
