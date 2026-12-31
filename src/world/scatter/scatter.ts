/* scatter.ts - the ground-cover placement core (PV-a, kind-generic for V1a):
 * pure CPU, no three.js.
 * Purpose: answer "what stands in this 8 m cell of an unlimited world" from the
 * world seed alone, so the same place has the same plants forever and nothing is
 * stored (TERRAIN_GUIDE 15). Density reuses the ground's OWN rules
 * (world/materials/splat.ts): slope, height, curvature, moisture and the splat
 * weights, so a rock lands on scree and a shrub in a damp meadow, never either of
 * them glued to a wall. The per-kind rules are in flora.ts; the renderer
 * (render/scatter/) only streams and draws what this returns.
 *
 * Inputs: a seed, the model count with each model's size (height and width
 * across) in metres, a
 * `ScatterProbe` (the height field + the two material fields, the same objects
 * workers/fieldJob.ts builds), the kind's SCATTER_V1 entry, and its rule.
 * Outputs: instance records written into a caller-owned Float32Array, 13 floats
 * per instance, laid out exactly as the vertex shader reads them (aXZ, aCuts,
 * aRotTilt, aParams, aBirth) - see INSTANCE_STRIDE below. The record IS the GPU buffer,
 * so the layout is a wire format, not an internal detail.
 *
 * Placement (TERRAIN_GUIDE 16 item 1): cell (ix, iz) hashes to one rng stream;
 * `maxPerCell` candidates each land at a uniform point of the cell, are kept
 * with probability `d = densityAt(x, z)`, and then get scale (biased small by
 * `rng()^3`, then clamped up so the rock is at least `minAcrossM` wide), yaw, a
 * downhill lean, a model index and an albedo gain - in that FIXED order, because
 * the sequence is the world: reordering the draws re-sculpts every seed, while
 * clamping a drawn value does not.
 * Model (V1b): by default the model index is a uniform draw, which is right for
 * rocks and shrubs and wrong for trees, where the SPECIES follows the place. A
 * kind can answer that question itself with `modelPick` (see `CellKind`).
 *
 * Height (item 3, the critical one): the record carries the three baked cut
 * channels of its own point MINUS the sink, and the vertex shader blends them
 * with the SAME `cutsBlend` the terrain uses. A rock therefore follows the
 * surface the GPU is drawing as the camera moves, instead of sitting on a CPU
 * height that was true when the cell was generated (which is how rocks float at
 * distance). Burying the sink in the channels is exact because `blend3` is a
 * nest of mixes whose weights sum to 1, and it saves a per-model uniform.
 *
 * Determinism: every draw comes from core/rng.ts `rand(seed, purpose, ix, iz, n)`
 * and one Simplex2 stream keyed by the seed. No Math.random().
 *
 * How to change safely: adding a per-instance field means (a) a new slot in the
 * record, (b) an attribute in scatterSystem.ts, (c) a declaration in
 * shaders/scatter.vert.glsl, and (d) bumping nothing else - the record is not
 * persisted, so an old shot just regenerates. Changing the DENSITY rules changes
 * which cells are populated: re-run scatter.test.ts and flora.test.ts (they pin
 * the meadow/scree gate, the shrub gates and the sea floor) and re-shoot
 * veg_walk/veg_slope/veg_bush. */
import { clamp, lerp, smoothstep } from '../../core/math';
import { hashString, rngStream } from '../../core/rng';
import { type ScatterKindTuning } from '../../config/scatterKinds';
import { WATER_V1 } from '../../config/water';
import { Simplex2 } from '../noise/simplex';
import type { HeightField } from '../height/height';
import { queryAt, type FieldProbe, type SplatQuery } from '../materials/splat';

/** Record layout: 14 floats, the exact order the vertex shader reads. */
export const INSTANCE_STRIDE = 14;
export const I_X = 0;
export const I_Z = 1;
export const I_H_FULL = 2; // the planted base: R2 cut channels at (x, z) - sink
export const I_H_MID = 3;
export const I_H_LOW = 4;
export const I_COS = 5; // yaw, as cos/sin so the shader needs no trig
export const I_SIN = 6;
export const I_TILT_X = 7; // axis-angle lean, y implicit 0 (see `leanOf`)
export const I_TILT_Z = 8;
export const I_SCALE = 9;
export const I_TINT = 10;
export const I_MODEL = 11;
/** When this instance became drawable, in `uTime` seconds (lib/vegReveal.glsl
 * ramps `keep` up from it). The stream stamps it the moment a cell lands; the
 * generator writes 0 and the stream overwrites, so a cell that arrives late
 * dithers in over `uRevealS` instead of popping at full strength. */
export const I_BIRTH = 12;
/** SC1-S2g: the `uTime` second the OWNER (lod/owner.ts) moved this instance to a new
 * form, signed by the direction it moved - `+` outward (a nearer form to a farther one),
 * `-` inward. 0 means "no stamped transition", which is every instance until the owner
 * changes its mind, and `vegFade` then plays the distance's own weight exactly as it did
 * before this slot existed. The GPU reads it and rate-limits the hand-over over
 * `uRevealS`; it never derives a form from its own eye depth (docs/LOD_AUDIT.md 1 #4,
 * SC1's point).
 * ONE float, not three (`from`, `to`, `start`): the shader needs the second and which
 * way the change went, and which form is leaving follows from the direction plus whether
 * THIS draw has an arrival ramp (`uFadeIn.y > 0` = it fades in with distance). The
 * planner asked for one slot if it could be done cleanly (16:17); this is the clean
 * form, and it keeps the wire format at one added float for the worker, the buffers and
 * the attributes. */
export const I_STAMP = 13;

/** What a scatter source may ask about a place. `HeightV1` is the production
 * implementation; a test hands a plane or a ramp, which is how the meadow/scree
 * gate is pinned without sculpting a landscape. */
export interface ScatterProbe {
  height: Pick<HeightField, 'heightAt' | 'cutsAt'>;
  fields: FieldProbe;
  /** World Y of the sea surface: nothing grows under it (WATER_V1.seaLevelM). */
  seaLevelM: number;
}

/** Finite-difference half-step for the downhill direction, metres. Deliberately
 * finer than SPLAT_V1.sampleStepM: the lean is a local contact question ("which
 * way does this 1 m rock tip"), while the rules ask about the landform. */
const LEAN_STEP_M = 1;

/** Unit downhill direction + its steepness. Returns false on flat ground, where
 * the lean has no direction to lean toward. */
function leanOf(
  height: ScatterProbe['height'],
  x: number,
  z: number,
  out: { dx: number; dz: number; slopeDeg: number },
): boolean {
  const gx =
    (height.heightAt(x + LEAN_STEP_M, z) - height.heightAt(x - LEAN_STEP_M, z)) /
    (2 * LEAN_STEP_M);
  const gz =
    (height.heightAt(x, z + LEAN_STEP_M) - height.heightAt(x, z - LEAN_STEP_M)) /
    (2 * LEAN_STEP_M);
  const g = Math.hypot(gx, gz);
  out.slopeDeg = (Math.atan(g) * 180) / Math.PI;
  if (g < 1e-4) {
    out.dx = 0;
    out.dz = 0;
    return false;
  }
  out.dx = -gx / g;
  out.dz = -gz / g;
  return true;
}

/** One model's physical size in metres, from the bake manifest or from
 * the generated bush's own bounding box (V1a): `heightM` drives the sink,
 * `acrossM` the crumb floor. For a scanned rock the manifest stores a radius, so
 * `acrossM` is 2 x that - the width a viewer uses to decide "stone or speck of
 * dirt". */
export interface ModelSize {
  readonly heightM: number;
  readonly acrossM: number;
}

/** One kind's own density, 0..1+, judged on the splat query this cell point
 * already paid for (flora.ts holds the two rules). The shared gates - the shore
 * ramp, the cliff-face reject and the cluster mask - are applied by
 * `CellScatter` on top of whatever this returns. */
export type DensityRule = (x: number, z: number, q: SplatQuery) => number;

/** A density rule that may abstain: `null` means "the habitat lab has no opinion
 * here, use the kind's own rule" (docs/G13_HABITAT.md 5, H5c). Abstaining is the
 * identity, and it is the shape the lab hands back while it is closed, so the
 * shipped numbers are never a special case in this file.
 * `cluster` is this kind's cluster mask at the point (the same number the shipped
 * rule multiplies by). It is handed IN because a composition that names its own
 * ground needs to lift the floor of that mask - the shipped floor belongs to the
 * shipped rule's idea of where the kind grows, and on ground the composition names
 * it sits at its floor, which would strangle the drift before it starts. The
 * composition may use it or ignore it; it never re-derives the field. */
export type LabDensity = (x: number, z: number, q: SplatQuery, cluster: number) => number | null;

/** What makes a kind of ground cover itself: the rng stream it draws from, the
 * noise field it clumps on, and its density rule. */
export interface CellKind {
  /** rng purpose, e.g. 'scatter.rock'. Part of the world's identity: changing it
   * re-rolls every instance of the kind. */
  stream: string;
  /** The cluster field's hash key. Defaults to `${stream}.cluster`; the rocks
   * pass the original 'scatter.cluster' so PV-a2's grouping does not move. */
  clusterKey?: string;
  density: DensityRule;
  /** The density the HABITAT LAB runs instead (docs/G13_HABITAT.md 5, H5c): the
   * composition's own opinion about where this kind belongs, so a shrub drift sits
   * on the dry convex ground the table names and not in the damp hollow the
   * shipped rule prefers. Answers `null` - "no opinion" - while the lab is closed,
   * for a composition without this layer, and for every kind that does not ask, so
   * the shipped placement never calls it. The shared gates below still apply: the
   * composition decides WHERE, the scatter still refuses a beach and a wall. When
   * it answers, the returned number IS the density: it has the clustering the
   * composition wants inside it (see `LabDensity`). */
  densityLab?: LabDensity;
  /** Size against the kind's own range at a place (1 = unchanged); no randomness. */
  scaleAt?: (q: SplatQuery) => number;
  /** Which model (variant / species) this instance gets. The default is the
   * uniform draw every kind used before V1b. A kind whose model depends on the
   * place - trees take the species whose altitude / wetness / shelter gates the
   * ground favours - supplies this. It MUST consume the same FIXED number of draws
   * from `rng` for every candidate (trees: two), so the record sequence per
   * candidate stays fixed; return -1 for "no instance
   * after all" (every species' gate failed even though the density passed). */
  modelPick?: (x: number, z: number, q: SplatQuery, rng: () => number) => number;
}

/** One scatter kind over one world. Stateless apart from the noise stream and a
 * scratch buffer, so it is safe to keep for the whole session. */
export class CellScatter {
  /** Grouping mask: instances come in bands and clusters, not a Poisson sprinkle.
   * A gradient-noise field stands in for the brief's `valueNoise` (same job: a
   * smooth 0..1 field at one wavelength), and it is seeded the same way as every
   * other field in world/materials so the pattern cannot drift with a re-seed. */
  private readonly cluster: Simplex2;
  private readonly cuts: Float32Array = new Float32Array(3);
  private readonly grad = { dx: 0, dz: 0, slopeDeg: 0 };

  /** @param modelSizes the size of each model in metres, indexed by the model
   * number the record stores: the sink is a fraction of the instance's OWN height
   * and the crumb floor is a fraction of its OWN width across, so the core needs
   * both (see `generateCell`). */
  constructor(
    private readonly seed: number,
    private readonly modelCount: number,
    private readonly modelSizes: readonly ModelSize[],
    private readonly probe: ScatterProbe,
    private readonly cfg: ScatterKindTuning,
    private readonly kind: CellKind
  ) {
    if (modelSizes.length < modelCount) {
      throw new Error(`scatter: ${modelCount} models, ${modelSizes.length} sizes`);
    }
    this.cluster = new Simplex2(
      seed ^ hashString(kind.clusterKey ?? `${kind.stream}.cluster`)
    );
  }

  /** The cluster multiplier in [floor, floor + gain]: 1 is "neutral", below it
   * the cell is a leave-behind, above it a group. */
  clusterMask(x: number, z: number): number {
    const c = this.cfg;
    const n =
      0.5 + 0.5 * this.cluster.value(x / c.clusterWavelengthM, z / c.clusterWavelengthM);
    let m = c.clusterFloor + c.clusterGain * smoothstep(c.clusterLo, c.clusterHi, n);
    if (c.clusterWarpM > 0) {
      /* TWO octaves of the short field, both sampled offset from the big one so the
       * three are independent, all from the one seeded noise (same seed, same
       * groves). Planner V1b-fix (a) asked for a ~30 m warp; the probe
       * (tools/probe_grove_row.mjs, deleted after this) showed the grove mask was
       * ALREADY ragged at 10 m and the alt/moisture/crest gates were flat, so the
       * row was not the front - it was the CELL LATTICE: a near-uniform density
       * keeps about one candidate per 12 m cell everywhere, and one-per-cell is a
       * grid you can see down a sight line.
       *  - the octave at `clusterWarpM` (~30 m) bends the front, so a grove edge is
       *    the intersection of two contours and never a straight line;
       *  - the octave at a third of it lands at about the cell size, so it decides
       *    per CELL whether the cell plants all its candidates or none: clumps of
       *    three and gaps of ten metres at the same mean density, which is what a
       *    stand actually looks like. */
      const w = c.clusterWarpM;
      const mid = smoothstep(
        0.3,
        0.7,
        0.5 + 0.5 * this.cluster.value(x / w + 31.7, z / w - 11.3)
      );
      const fine = smoothstep(
        0.25,
        0.75,
        0.5 + 0.5 * this.cluster.value((x - 240) / (w / 3) + 7.9, z / (w / 3) + 19.1)
      );
      m *= lerp(1 - c.clusterWarpGain, 1, mid) * (0.35 + 0.65 * fine);
    }
    return m;
  }

  /** Probability that a candidate at (x, z) becomes an instance, 0..1: the gates
   * every kind shares, times the kind's own rule. The shared gates are the SHORE
   * ramp (R1d,: "rocks the same" - a boulder or a shrub on the sand
   * reads as a garden ornament, so the density ramps out over
   * WATER_V1.shore.vegFootM..vegTopM exactly like the grass does), the cliff-face
   * reject, and the cluster mask. */
  densityAt(x: number, z: number): number {
    return this.densityWith(x, z, splatQueryOf(this.probe, x, z));
  }

  /** `densityAt` with the splat query the caller already holds. `generateCell`
   * goes through this so the reject, the rule and the model pick all read ONE
   * query per candidate: `queryAt` is ~13 height-field samples, and a second query
   * could disagree with the first about a slope the first already gated.
   *
   * The shore band is `cfg.shoreFootM/shoreTopM` when the kind sets them, else the
   * shared `WATER_V1.shore.vegFootM/vegTopM`. A kind that lives ON the beach (palms,
   * V1c) must lower it, because the shared band exists precisely to keep cover off
   * the sand; the safety is that such a kind also has to carry shore weights in
   * `densityByLayer`, so it cannot follow the band into the water. */
  private densityWith(x: number, z: number, q: SplatQuery): number {
    const c = this.cfg;
    const shore = smoothstep(
      c.shoreFootM ?? WATER_V1.shore.vegFootM,
      c.shoreTopM ?? WATER_V1.shore.vegTopM,
      this.probe.height.heightAt(x, z) - this.probe.seaLevelM
    );
    if (shore <= 0) return 0;
    if (q.slopeDeg > c.slopeMaxDeg) return 0; // nothing glued to a wall
    /* the composition's density where it has one (0 in a hollow, high on the dry
     * convex shoulder it names); `null` is its silence and the kind's own rule
     * answers, which is every candidate in the shipped world. */
    const cluster = this.clusterMask(x, z);
    const lab = this.kind.densityLab ? this.kind.densityLab(x, z, q, cluster) : null;
    if (lab !== null) return clamp(lab * shore, 0, 1); // it already carries the clustering it wants
    return clamp(this.kind.density(x, z, q) * cluster * shore, 0, 1);
  }

  /** Write cell (ix, iz) into `out` at `offset` (floats). Returns the number of
   * instances written; the caller advances by count x INSTANCE_STRIDE. */
  generateCell(ix: number, iz: number, out: Float32Array, offset: number): number {
    const c = this.cfg;
    const rng = rngStream(this.seed, this.kind.stream, ix, iz);
    let n = 0;
    for (let k = 0; k < c.maxPerCell; k++) {
      const x = (ix + rng()) * c.cellM;
      const z = (iz + rng()) * c.cellM;
      const q = splatQueryOf(this.probe, x, z);
      if (rng() >= this.densityWith(x, z, q)) continue;
      const o = offset + n * INSTANCE_STRIDE;
      let s = lerp(c.scaleMin, c.scaleMax, rng() ** 3);
      const yaw = rng() * Math.PI * 2;
      // The lean: at most tiltMaxDeg, scaled by how steep the ground actually is
      // (a boulder on a 10 deg bench sits up; the same rock on 50 deg scree does
      // not), and randomised so a group is not all tilted the same way.
      const flat = !leanOf(this.probe.height, x, z, this.grad);
      const tilt = flat
        ? 0
        : ((c.tiltMaxDeg * Math.PI) / 180) *
          rng() *
          clamp(this.grad.slopeDeg / c.slopeMaxDeg, 0, 1);
      // The model: uniform unless the kind says the place decides (trees, V1b).
      const model = this.kind.modelPick
        ? this.kind.modelPick(x, z, q, rng)
        : Math.min(this.modelCount - 1, Math.floor(rng() * this.modelCount));
      if (model < 0) continue; // the pick's own gates rejected this candidate
      const tint = c.tintMin + c.tintSpan * rng();
      /* Crumb floor: the models span 0.36-4.2 m across, so one
       * scale range lets a small model come out at 12 cm and read as a dot. The
       * DRAWN scale is clamped up to the physical floor - the draw order is
       * untouched, so the same seed still puts the same instance in the same place
       * with the same model, only never smaller than `minAcrossM`. */
      const size = this.modelSizes[model]!;
      if (this.kind.scaleAt) s *= this.kind.scaleAt(q);
      s = Math.max(s, c.minAcrossM / size.acrossM);
      // The planted base: the cut channels MINUS the sink. `blend3` is a nest of
      // mixes whose weights sum to 1 (cuts.ts), so subtracting a constant before
      // the blend equals subtracting it after - the vertex shader can use the
      // blended height as-is, and every model shares one material because there
      // is no per-model sink uniform to bind. The sink scales with the instance:
      // it buries a fraction of its own height, never a fixed depth.
      // On a slope the downhill edge hangs free by about half the width x tan(what the lean
      // leaves over): bury half of that too.
      const over = Math.max(0, this.grad.slopeDeg - (tilt * 180) / Math.PI);
      const hang = this.kind.scaleAt && !flat ? 0.25 * size.acrossM * s * Math.tan((Math.min(over, 50) * Math.PI) / 180) : 0;
      const sink = c.sinkFrac * size.heightM * s + Math.min(hang, 0.35 * size.heightM * s);
      this.probe.height.cutsAt(x, z, this.cuts, 0);
      out[o + I_X] = x;
      out[o + I_Z] = z;
      out[o + I_H_FULL] = this.cuts[0]! - sink;
      out[o + I_H_MID] = this.cuts[1]! - sink;
      out[o + I_H_LOW] = this.cuts[2]! - sink;
      out[o + I_COS] = Math.cos(yaw);
      out[o + I_SIN] = Math.sin(yaw);
      // axis-angle for a lean toward (dx, dz): rotating +Y by t x p moves the top
      // by (-t.z, t.x), so t = (dz, -dx) * angle. Applied AFTER the yaw in the
      // shader, so the lean stays downhill however the model is spun.
      out[o + I_TILT_X] = this.grad.dz * tilt;
      out[o + I_TILT_Z] = -this.grad.dx * tilt;
      out[o + I_SCALE] = s;
      out[o + I_TINT] = tint;
      out[o + I_MODEL] = model;
      out[o + I_BIRTH] = 0; // the stream stamps the real arrival time (cellPlanner)
      out[o + I_STAMP] = 0; // and the selector stamps a form change (lodBuckets)
      n++;
    }
    return n;
  }
}

/** Draw this instance at all? The one distance rule the packer applies: past
 * `crumbCutoffM` an instance narrower than `crumbAcrossM` across is
 * skipped - at 40 m a 0.4 m stone is a couple of pixels, and a field of those
 * reads as dirt noise rather than as rocks. Pure so `plan` (counting) and `pack`
 * (writing) cannot drift, and so the rule is testable without a renderer.
 *
 * @param x,z the instance's world position
 * @param camX,camZ the camera it is judged from
 * @param acrossM the instance's width across, metres (scale x model width) */
export function keepsInstance(
  x: number,
  z: number,
  camX: number,
  camZ: number,
  acrossM: number,
  cfg: ScatterKindTuning
): boolean {
  if (cfg.crumbCutoffM <= 0) return true;
  const dx = x - camX;
  const dz = z - camZ;
  if (dx * dx + dz * dz <= cfg.crumbCutoffM * cfg.crumbCutoffM) return true;
  return acrossM >= cfg.crumbAcrossM;
}

/** The splat inputs at one point, in the units the rule bands are written in.
 * Split out because PV-b (shrubs, pebbles) asks the same question again at the
 * same point, and one `queryAt` is ~13 height-field samples. */
export function splatQueryOf(probe: ScatterProbe, x: number, z: number): SplatQuery {
  return queryAt(probe.height, probe.fields, x, z);
}
