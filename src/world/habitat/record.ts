/* world/habitat/record.ts - what the ground IS at one point: the habitat
 * record (docs/G13_HABITAT.md 3, the record section).
 * Purpose: one small immutable record every layer reads, so a forb, a bush, a
 * rock, the sward and the trail answer for the same patch of ground from the
 * same numbers. Today those numbers live in `FlowerCell` (world/scatter/
 * flowerField.ts) and in the splat query; this file re-exports that shape and
 * adds the four co-location distances the composition needs (trail, rock, bank,
 * hollow), so H2-H5 have somewhere to put rules without inventing a second model.
 * Inputs: the terrain-derived fields, plus whatever the co-location index says.
 * Outputs: a HabitatRecord, and `colocateGain` for a layer's rules.
 * Invariants: pure, no three.js, no randomness. The four terrain fields keep the
 * units `FlowerCell` documents (metres, degrees, 0..1, -1..+1). NO numeric
 * literal except 0, 1, 0.5: reach and gain are config (docs/G13_HABITAT.md 3b).
 * How to change safely: add a field here and fill it in `habitatRecordFrom`;
 * never recompute a field inside a consumer - that is how a second habitat model
 * starts, and the lab and the field then drift apart. */

/** Everything a composition layer may ask about. Distances are metres to the
 * NEAREST thing of that kind; `NO_COLOCATION` means the layer has no idea (the
 * index is not built yet), which every rule must read as "no gain". */
export interface HabitatRecord {
  /** 0 tidal, 1 saturated */
  readonly moisture: number;
  /** 1 - moisture is NOT the same field: dryness is the exposure term (aspect
   * + drainage), and H3's pale tips want it separate from water content. */
  readonly dryness: number;
  /** degrees from horizontal */
  readonly slopeDeg: number;
  /** -1 hollow, +1 crest */
  readonly curvature: number;
  /** metres above sea level */
  readonly heightM: number;
  /** dh/dx, dh/dz - points UPHILL, so atan2(gz, gx) is the aspect the face
   * tilts toward (the same pair flowerField's sun term uses). */
  readonly gx: number;
  readonly gz: number;
  readonly trailDistM: number;
  readonly rockDistM: number;
  readonly bankDistM: number;
  readonly hollowDistM: number;
}

/** The terrain half of the record: the fields the splat query already
 * produces. `FlowerCell` in world/scatter/flowerField.ts IS this type, so the
 * forb field and the habitat module read one list of fields, not two that can
 * drift apart (and structure_check's dupBlocks rule would rightly complain). */
export interface TerrainFields {
  /** ground height at the cell centre, metres */
  readonly h: number;
  /** degrees from horizontal */
  readonly slopeDeg: number;
  /** 0 tidal, 1 saturated */
  readonly moisture: number;
  /** -1 hollow, +1 crest */
  readonly curvature: number;
  /** dh/dx, dh/dz - points UPHILL, so atan2(gz, gx) is the aspect the surface
   * face tilts toward. */
  readonly gx: number;
  readonly gz: number;
}

/** The distance a co-location rule reaches, when nothing of that kind is
 * known or near. Infinity, not a big number: `colocateGain` divides by the
 * reach, and any finite stand-in would leak a little gain everywhere. */
export const NO_COLOCATION = Number.POSITIVE_INFINITY;

/** Which index a rule measures against. */
export type CoLocationKind = 'trail' | 'rock' | 'bank' | 'hollow';

export interface CoLocationRule {
  readonly near: CoLocationKind;
  /** metres; beyond it the rule is silent (gain 1) */
  readonly withinM: number;
  /** the multiplier AT the thing; 1.5 = fifty percent more of this layer */
  readonly gain: number;
  /** metres; INSIDE this the rule is silent too. A role that lives just OFF a
   * thing - dandelions on the downhill lip of a path, where the path surface
   * itself is bare dirt by H2 - cannot be a disc, because a disc's hottest ring
   * is exactly the surface nothing grows on. Absent means 0, and 0 is the disc,
   * term for term, which is what keeps every shipped rule the rule it was. */
  readonly fromM?: number;
}

/** What a caller has actually measured for one point. Every member is optional
 * on purpose: a distance nobody measures stays `NO_COLOCATION`, which
 * `colocateGain` reads as exactly 1. That is what lets the forb field take the
 * same product as the composition while the shipped world, which measures
 * nothing, multiplies exactly the bands it always did. */
export type CoLocationDistances = Partial<
  Pick<HabitatRecord, 'trailDistM' | 'rockDistM' | 'bankDistM' | 'hollowDistM'>
>;

/** The terrain half of the record, from the cell shape flowerField already
 * fills from the splat query. `dryness` and the distances arrive as H2-H4 build
 * their indices; until then they read as "unknown", which is neutral. */
export function habitatRecordFrom(
  c: TerrainFields,
  dryness = 0.5,
  colocation: CoLocationDistances = {}
): HabitatRecord {
  return {
    moisture: c.moisture,
    dryness,
    slopeDeg: c.slopeDeg,
    curvature: c.curvature,
    heightM: c.h,
    gx: c.gx,
    gz: c.gz,
    trailDistM: colocation.trailDistM ?? NO_COLOCATION,
    rockDistM: colocation.rockDistM ?? NO_COLOCATION,
    bankDistM: colocation.bankDistM ?? NO_COLOCATION,
    hollowDistM: colocation.hollowDistM ?? NO_COLOCATION
  };
}

function distanceTo(rec: HabitatRecord, kind: CoLocationKind): number {
  if (kind === 'trail') return rec.trailDistM;
  if (kind === 'rock') return rec.rockDistM;
  if (kind === 'bank') return rec.bankDistM;
  return rec.hollowDistM;
}

/** How much a distance counts for a rule: 0 outside its reach, `1` at the
 * hottest metre, linear between (a smoothstep would need a second config number
 * per rule for a metre-scale effect).
 *
 * With no `fromM` this is the ramp the field has always had - 1 touching the
 * thing, easing to 0 at `withinM`. With `fromM` it is a BAND: silent inside the
 * thing (the path, the stone), peaking halfway across the reach, silent past it.
 * The two shapes share the linear ramp so a rule with `fromM: 0` is the old
 * number for every distance, not a close approximation of it. */
function ruleWeight(d: number, r: CoLocationRule): number {
  const from = r.fromM ?? 0;
  if (from === 0) return 1 - clamp0to1(d / r.withinM);
  const mid = from + (r.withinM - from) * 0.5;
  return d <= mid ? clamp0to1((d - from) / (mid - from)) : 1 - clamp0to1((d - mid) / (r.withinM - mid));
}

/** The layer's co-location multiplier at this point: 1 away from everything,
 * `gain` touching the thing, linear between (a smoothstep would need a second
 * config number per rule for a metre-scale effect). A rule whose index is not
 * built yet reads NO_COLOCATION and contributes exactly 1, so adding a rule to
 * a composition cannot change the field before its index exists. */
export function colocateGain(rec: HabitatRecord, rules: readonly CoLocationRule[]): number {
  let g = 1;
  for (const r of rules) {
    const d = distanceTo(rec, r.near);
    if (!Number.isFinite(d)) continue;
    g *= 1 + (r.gain - 1) * ruleWeight(d, r);
  }
  return g;
}

/** How much this point IS a site for the layer: 1 touching the thing, 0 past
 * every rule's reach, linear between - the same ramp `colocateGain` uses.
 *
 * The gain answers "how much more of this layer here"; this answers "is here a
 * place this layer grows at all", which is a different question at metre scale.
 * A drift ribbon is tens of metres wide and decides where in the OPEN a species
 * grows; the ground against a stone or just off a trail is a site of its own, and
 * multiplying its gain by a drift that happens not to reach there gives 0 times
 * anything. So a placement model that wants a ring of daisies around a boulder -
 * what the reference meadows show - needs both numbers. A rule whose index is not
 * built reads NO_COLOCATION, so this is 0 and nothing opens. */
export function colocatePresence(rec: HabitatRecord, rules: readonly CoLocationRule[]): number {
  let p = 0;
  for (const r of rules) {
    const d = distanceTo(rec, r.near);
    if (!Number.isFinite(d)) continue;
    p = Math.max(p, ruleWeight(d, r));
  }
  return p;
}

function clamp0to1(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
