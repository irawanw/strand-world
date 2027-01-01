/* farRills.ts - gullies for the mountains on the horizon.
 * Purpose: the fine window ends 8 km out and the far mesh has a point every 100 m or more, so a volcano 20 km away
 *   was a smooth cone. This cuts its big gullies into a picture the far shading reads (render/tsl/landLookTsl.ts).
 * Inputs: real heights round the wide window's centre (farGrid), the place's gully tuning, the cut made before.
 * Outputs: farGrid, cutFar -> heights and gullies, both in units FAR_SCALE times as large as the near ones.
 * Method: rills.ts on a world shrunk FAR_SCALE times in all three directions: slopes stay what they are, and the
 *   gullies come out FAR_SCALE times as wide and deep, which is what the eye can still tell at that distance.
 * Invariants: pure; a centre moved by the wide window's own step keeps the squares both have (8 km = 1 square).
 * How to change safely: FAR_SCALE ties the far picture to the near one's grid; WIDE in groundWindow.ts must follow. */
import type { RillTuning } from '../../config/ground/erosion';
import type { GridSpec } from './place';
import { FINE, WIDE, type Centre } from './groundWindow';
import { cutRills, RILL_GRID, type RillCut } from './rills';

export const FAR_SCALE = WIDE.cellM / FINE.cellM;
const MARGIN = 96;

/** Finer tiles than the wide mesh takes: a peak must not be the mean of its surroundings. */
export const farGrid = (c: Centre): GridSpec => ({ ...WIDE, ...c, n: WIDE.n + 2 * MARGIN, zoom: WIDE.zoom + 1 });

export interface FarCut { readonly at: Centre; readonly rills: RillCut; readonly h: Float32Array }

/** `h` = heights on farGrid(at), metres. */
export function cutFar(h: Float32Array, at: Centre, t: RillTuning, had: FarCut | null): FarCut {
  const m = WIDE.n + 2 * MARGIN, small = h.map((y) => y / FAR_SCALE), texel = (c: number): number => c / WIDE.cellM - MARGIN;
  const cells = (d: number): number => Math.round(d / FAR_SCALE / RILL_GRID.cellM);
  const foot: RillTuning = { ...t, footM: [t.footM[0] / FAR_SCALE, t.footM[1] / FAR_SCALE] };
  const rills = cutRills({ h: small, m, cellM: FINE.cellM, i0: texel(at.cx), j0: texel(at.cz), margin: MARGIN }, foot,
    had?.rills, had ? cells(at.cx - had.at.cx) : 0, had ? cells(at.cz - had.at.cz) : 0);
  const inner = new Float32Array(WIDE.n * WIDE.n);
  for (let j = 0; j < WIDE.n; j++) inner.set(small.subarray((j + MARGIN) * m + MARGIN, (j + MARGIN) * m + MARGIN + WIDE.n), j * WIDE.n);
  return { at, rills, h: inner };
}
