/* phenology.ts - OAK3-N4/SEASONS: the species' leaf calendar as KEYFRAMES. Code only
 * interpolates between keys (wrapping at the new year); all colours and shares are data.
 * A leaf's per-build rank decides when it turns and falls, so changing season is uniforms. */
export type Rgb = readonly [number, number, number];

export interface PhenologyKey {
  doy: number;
  leafFrac: number;      // share of leaves present (0 bare .. 1 full)
  sizeFrac: number;      // expansion of a present leaf (spring flush ~0.55)
  green: Rgb;            // multiplier on the leaf's baked albedo
  greenVar: number;      // per-leaf variation around it
  turnFrac: number;      // share of present leaves that have turned
  turned: Rgb;           // autumn tint at this key
}

export interface PhenologyRow {
  keys: readonly PhenologyKey[]; // sorted by doy, ascending
  marcescence: number;           // share of brown leaves retained in winter
}

export const OAK_PHENOLOGY: PhenologyRow = {
  keys: [
    { doy: 20, leafFrac: 0.16, sizeFrac: 0.9, green: [0.55, 0.42, 0.28], greenVar: 0.1, turnFrac: 1, turned: [1.14, 0.59, 0.30] }, // pale tan-brown marcescent leaves on juvenile wood
    { doy: 120, leafFrac: 0.70, sizeFrac: 0.55, green: [0.95, 1.15, 0.55], greenVar: 0.15, turnFrac: 0, turned: [1.1, 0.85, 0.3] },
    { doy: 200, leafFrac: 1.00, sizeFrac: 1.0, green: [0.75, 1.0, 0.62], greenVar: 0.1, turnFrac: 0, turned: [1.1, 0.8, 0.3] },
    { doy: 290, leafFrac: 0.80, sizeFrac: 1.0, green: [0.7, 0.95, 0.55], greenVar: 0.12, turnFrac: 0.7, turned: [1.5, 0.5, 0.14] }, // ochre -> rust, not olive
    { doy: 320, leafFrac: 0.30, sizeFrac: 0.95, green: [0.6, 0.8, 0.5], greenVar: 0.1, turnFrac: 1, turned: [1.0, 0.42, 0.18] },
  ],
  marcescence: 0.16,
};

export interface PhenologySample {
  leafFrac: number; sizeFrac: number; turnFrac: number;
  green: Rgb; turned: Rgb; greenVar: number;
}

/** Interpolate the calendar at any doy, wrapping over 365. Pure and continuous at the wrap. */
export function phenologyAt(row: PhenologyRow, doy: number): PhenologySample {
  const k = row.keys;
  const d = ((doy % 365) + 365) % 365;
  const exact = k.find((v) => v.doy === d);
  if (exact) return { leafFrac: exact.leafFrac, sizeFrac: exact.sizeFrac, turnFrac: exact.turnFrac,
    green: exact.green, turned: exact.turned, greenVar: exact.greenVar };
  const next = k.findIndex((v) => v.doy > d);
  // next = -1 means "past the last key" (wrap to the first); next = 0 means "before the
  // first key" (wrap back from the last). Both use the same cross-year span, but `into`
  // is measured from the last key in different years.
  const wraps = next <= 0;
  const a = wraps ? k[k.length - 1]! : k[next - 1]!;
  const b = wraps ? k[0]! : k[next]!;
  const span = wraps ? 365 - a.doy + b.doy : b.doy - a.doy;
  const into = wraps ? (next === 0 ? (365 - a.doy) + d : d - a.doy) : d - a.doy;
  const t = Math.max(0, Math.min(1, into / span));
  const mix = (x: number, y: number): number => x + (y - x) * t;
  const rgb = (x: Rgb, y: Rgb): Rgb => [mix(x[0], y[0]), mix(x[1], y[1]), mix(x[2], y[2])];
  return {
    leafFrac: mix(a.leafFrac, b.leafFrac), sizeFrac: mix(a.sizeFrac, b.sizeFrac),
    turnFrac: mix(a.turnFrac, b.turnFrac), green: rgb(a.green, b.green),
    turned: rgb(a.turned, b.turned), greenVar: mix(a.greenVar, b.greenVar),
  };
}
