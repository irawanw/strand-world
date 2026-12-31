/* world/habitat/habitat.ts - "does this ground suit this layer", one function
 * for every layer kind (docs/G13_HABITAT.md 3).
 * Purpose: the terrain half of the habitat model. A layer names the bands it
 * tolerates; this answers 0..1 for one record. The forb field's private
 * `habitatAt` in world/scatter/flowerField.ts is the same product in the same
 * order, so when a reader switches here the pixels cannot move.
 * Inputs: a HabitatRecord, a HabitatBands (every band optional - a layer that
 * does not care about dryness simply omits it), and the frame's sun bearing.
 * Outputs: 0..1, and `sunTerm` on its own for the `layers` debug view.
 * Invariants: pure, no three.js, no randomness, no config import. Multiplying
 * only the bands present is what keeps the forb product identical. NO numeric
 * literal except 0, 1, 0.5 and pi (docs/CODE_RULES.md 4a).
 * How to change safely: any new band is a field on HabitatBands AND a line in
 * `habitatAt` AND a check in composition.ts's validator, in one commit; a band
 * the validator does not know about would sail through the composition test. */
import { band, type Band } from './band';
import type { HabitatRecord } from './record';

/** One band per field. A missing band means "no opinion" (factor 1), which is
 * how a forb keeps its four-band behaviour while a bush uses six. */
export interface HabitatBands {
  readonly moisture?: Band;
  /** the aspect term, NOT raw slope: +1 faces the warm bearing, -1 away */
  readonly sun?: Band;
  readonly curvature?: Band;
  readonly slopeDeg?: Band;
  readonly dryness?: Band;
  readonly heightM?: Band;
}

/** The band names in product order, shared with the validator so the two can
 * never disagree about which bands `habitatAt` multiplies. */
export const HABITAT_BANDS = ['moisture', 'sun', 'curvature', 'slopeDeg', 'dryness', 'heightM'] as const;
export type HabitatBandName = (typeof HABITAT_BANDS)[number];

export interface HabitatFrame {
  /** compass bearing of the warm side, radians, world XZ (the same number
   * FLOWER_COMPOSITION_V1.sunFacingRad carries for the forb field) */
  readonly sunFacingRad: number;
}

/** sin(slope) is how hard the face tilts, cos(aspect - sunFacing) whether it
 * tilts toward the warm direction; +1 hot, -1 cool. Straight from the forb
 * field's sun term, unchanged. */
export function sunTerm(rec: HabitatRecord, sunFacingRad: number): number {
  return (
    Math.sin((rec.slopeDeg * Math.PI) / 180) *
    Math.cos(Math.atan2(rec.gz, rec.gx) - sunFacingRad)
  );
}

export function habitatAt(rec: HabitatRecord, bands: HabitatBands, frame: HabitatFrame): number {
  let v = 1;
  if (bands.moisture) v *= band(rec.moisture, bands.moisture);
  if (bands.sun) v *= band(sunTerm(rec, frame.sunFacingRad), bands.sun);
  if (bands.curvature) v *= band(rec.curvature, bands.curvature);
  if (bands.slopeDeg) v *= band(rec.slopeDeg, bands.slopeDeg);
  if (bands.dryness) v *= band(rec.dryness, bands.dryness);
  if (bands.heightM) v *= band(rec.heightM, bands.heightM);
  return v;
}

/** Read one band of a record, for the `layers` false-colour view and the
 * validator's range check. */
export function bandValue(rec: HabitatRecord, name: HabitatBandName, frame: HabitatFrame): number {
  if (name === 'moisture') return rec.moisture;
  if (name === 'sun') return sunTerm(rec, frame.sunFacingRad);
  if (name === 'curvature') return rec.curvature;
  if (name === 'slopeDeg') return rec.slopeDeg;
  if (name === 'dryness') return rec.dryness;
  return rec.heightM;
}
