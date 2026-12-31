/* grassBlade.ts - one blade from (patch, slot): the CPU twin of the grass
 * vertex shader's placement and height stages, and the census of the patch
 * the eye stands in.
 *
 * Function names follow the shader stages (shaders/grass/*.glsl) so a change
 * on one side has an obvious counterpart on the other. This twin covers
 * placement, population, clumping, the moss cull and the base height; the
 * shader's later stages (fades, stem scale, width chain, bend) are GPU-only.
 * Known drift vs the shader (telemetry only, pixels unaffected): the moss cull
 * here is the old hard `mask > 0.5`, the shader thins tussocks gradually
 * (k.w < 0.85 x mask); the population test here is `pop < share`, the
 * shader's step is `pop <= share`; the moisture height term (docs/G13_HABITAT.md
 * 4 H3) is shader-only because `bladeOf` has no field to read, so the census
 * reports the height before moisture - placement, hashes and the tuft cell are
 * unaffected, and the tuft cell arrives with `kind`, so the twins agree on
 * WHERE a blade is, which is all the census is used for. */
import { lerp } from '../../core/math';
import { GRASS_V1, type GrassKindTuning } from '../../config/grass';
import { bladeJitter, fieldNoise, grassHash, hash22, mossPatch } from './grassField';
import { A_GRASS, sampleBlock, type GrassPatch } from './grassPatch';
import { REAL_V1, realOn } from '../../config/realism';

const fract = (v: number): number => v - Math.floor(v);

/** One blade, exactly as the vertex shader builds it (see `bladeOf`). */
export interface GrassBlade {
  x: number;
  z: number;
  heightM: number;
  widthM: number;
  /** Facing yaw, radians. */
  yaw: number;
  /** Wind phase offset, radians. */
  phase: number;
  /** Static curl direction, -1..1. */
  curl: number;
  /** The thinning draw: this blade survives while `thin <= keep`. */
  thin: number;
  /** The dry-straw draw: this blade is straw when `dry < kind.dryMix`. */
  dry: number;
  /** The density draw: this blade survives while `dens <= density`. */
  dens: number;
  /** true when the blade drew the TUSSOCK population (the pulled one);
   * `masked` is true only for a tussock standing in an empty cell. Mirrors the
   * shader's `isTussock` and its one `return`. */
  tussock: boolean;
  masked: boolean;
  /** the low-frequency density field multiplier at the blade's own place,
   * 0..1-ish; the survival test is `dens <= density * fieldD`. */
  fieldD: number;
}

/* ------------------------------------------------------------------- a blade */

/** The rank-1 golden-ratio sequence (R2, Roberts 2018 - the standard cheap
 * low-discrepancy point set) blades are scattered with. A lattice (or a linear
 * congruential map) visits the SAME cell centres in every patch, which shows as
 * rows and an 8 m grid. R2 is low-discrepancy for
 * ANY prefix, so a tier with fewer slots thins in place instead of emptying one side
 * of the patch, and each patch gets its own offset (grassHash salt 5) so neighbouring
 * patches stop lining up. Both multipliers are irrational, so the sequence never
 * falls into a repeating pattern. The GPU derives the same point in grass.vert.glsl;
 * keep the two in step or the census test stops describing what is drawn. */
export const R2_X = 0.7548776662;
export const R2_Z = 0.569840291;

/** Root position: the R2 point of this slot in its patch plus the sub-cell
 * jitter (twin of bladeRootXZ in shaders/grass/bladePlace.glsl). */
function bladeRootXZ(ix: number, iz: number, slot: number, h: number[], kind: GrassKindTuning,
                     patchM: number, out: GrassBlade): void {
  const jitter = bladeJitter(kind);
  const off = grassHash(ix, iz, 0, 5); // one offset per patch
  const rx = fract(off[0]! + (slot + 0.5) * R2_X);
  const rz = fract(off[1]! + (slot + 0.5) * R2_Z);
  out.x = ix * patchM + fract(rx + (h[0]! - 0.5) * jitter) * patchM;
  out.z = iz * patchM + fract(rz + (h[1]! - 0.5) * jitter) * patchM;
}

/** Population and clumping (twin of bladeClump): a tussockShare of the slots
 * are tussocks, masked in empty clump cells and pulled toward the jittered cell
 * centre. The pull is skipped at pull 0 so moss keeps its exact positions
 * (float `centre + (x - centre)` is not bit-identity). Returns the clump cell. */
function bladeClump(ix: number, iz: number, slot: number, kind: GrassKindTuning,
                    out: GrassBlade): [number, number] {
  const pop = grassHash(ix, iz, slot, 8.17)[3]!;
  const tussock = pop < tussockShareAt(kind, out.x, out.z);
  out.tussock = tussock;
  const cm = kind.clumpCellM;
  const cx = Math.floor(out.x / cm);
  const cz = Math.floor(out.z / cm);
  out.masked = tussock && hash22(cx + 37.13, cz + 37.13)[0] < kind.clumpEmpty;
  if (tussock && kind.clumpPull > 0) {
    const cA = hash22(cx, cz);
    const size =
      kind.clumpSize[0] + (kind.clumpSize[1] - kind.clumpSize[0]) * hash22(cx + 13.31, cz + 13.31)[0];
    const centX = (cx + 0.5 + (cA[0] - 0.5) * kind.clumpJitter) * cm;
    const centZ = (cz + 0.5 + (cA[1] - 0.5) * kind.clumpJitter) * cm;
    out.x = centX + (out.x - centX) * (1 - kind.clumpPull) * size;
    out.z = centZ + (out.z - centZ) * (1 - kind.clumpPull) * size;
  }
  return [cx, cz];
}

/** Moss cull (twin of bladeMossField): no GRASS tussock stands on a moss patch;
 * the MOSS kind's blades ARE the moss. Runs after the pull, like the shader.
 * `mossBias` is the cell's bias from the probe (0 = pure-hash callers). */
function bladeMossCull(kind: GrassKindTuning, mossBias: number, out: GrassBlade): void {
  if (out.tussock && kind !== GRASS_V1.moss && mossPatch(out.x, out.z, mossBias, 0, 1) > 0.5) {
    out.masked = true;
  }
}

/** Drift density + base height (twin of bladeBaseHeight's first terms): the
 * hash height x the drift field x the population multiplier (per-clump for
 * tussocks, the carpet range otherwise). */
function bladeBaseHeight(kind: GrassKindTuning, g: number[], cell: [number, number], out: GrassBlade): void {
  const fx = out.x / kind.fieldScaleM;
  const fz = out.z / kind.fieldScaleM;
  out.fieldD = kind.fieldDens[0] + (kind.fieldDens[1] - kind.fieldDens[0]) * fieldNoise(fx, fz);
  const lfH = fieldNoise(fx + 13.7, fz + 13.7);
  const clumpH = hash22(cell[0] + 5.71, cell[1] + 5.71)[0];
  const tussockH = kind.clumpHeight[0] + (kind.clumpHeight[1] - kind.clumpHeight[0]) * clumpH;
  const carpetH = kind.carpetHeight[0] + (kind.carpetHeight[1] - kind.carpetHeight[0]) * g[3]!;
  out.heightM *=
    (kind.fieldHeight[0] + (kind.fieldHeight[1] - kind.fieldHeight[0]) * lfH) *
    (out.tussock ? tussockH : carpetH);
  if (kind.patchVar) out.heightM *= 1 + (rotNoise(out.x, out.z, kind.patchVar[0], 73.9) - 0.5) * kind.patchVar[2];
}

/** The tussock share at a (pre-pull) root: tussockShare x the clump-zone
 * multiplier (twin of bladeClump's `zone`, bladePlace.glsl). */
export function tussockShareAt(kind: GrassKindTuning, x: number, z: number): number {
  if (!kind.clumpZone) return kind.tussockShare;
  const zn = rotNoise(x, z, kind.clumpZone[0], 61.7);
  const t = Math.min(1, Math.max(0, (zn - 0.25) / 0.5));
  return kind.tussockShare * (kind.clumpZone[1] + (kind.clumpZone[2] - kind.clumpZone[1]) * t * t * (3 - 2 * t));
}

/** Twin of grassRotNoise (bladeUniforms.glsl): fieldNoise on a 37-deg rotated domain. */
function rotNoise(x: number, z: number, scaleM: number, seed: number): number {
  const qx = x / Math.max(scaleM, 0.05);
  const qz = z / Math.max(scaleM, 0.05);
  return fieldNoise(qx * 0.8 - qz * 0.6 + seed, qx * 0.6 + qz * 0.8 + seed);
}

/** One blade of one patch, from the hash alone: the CPU twin of the vertex
 * shader's placement and base-height stages. The GPU derives blades itself;
 * this exists so the derivation is testable and so `censusAt` can count what
 * the eye stands in. Hash channels: h (salt 1) = jitter.xy, height, width;
 * g (2) = yaw, phase, thin, carpet height; k (3) = curl, dry, density. */
export function bladeOf(
  ix: number,
  iz: number,
  slot: number,
  kind: GrassKindTuning,
  patchM: number,
  out: GrassBlade,
  /** the cell's moss-patch bias (0 = no probe: the bias-0 cull) */
  mossBias = 0
): GrassBlade {
  const h = grassHash(ix, iz, slot, 1);
  const g = grassHash(ix, iz, slot, 2);
  const k = grassHash(ix, iz, slot, 3);
  bladeRootXZ(ix, iz, slot, h, kind, patchM, out);
  /* RL2.2 CP2.2: real mode reads the shape group's length spread instead of the
   * kind's heightExp (more long blades); the same predicate as
   * render/grass/grassKindUniforms.ts heightUniforms - turf and moss keep theirs on
   * both sides. Unarmed (live) this is `kind.heightExp`, exactly as before.
   * CP2.2c: the SHADED blade fades the spread back to the kind's exponent past
   * uFan3Fade (bladeBaseHeight), because that is where CP2.2's cost is. This twin
   * is camera-independent by construction - it exists so censusAt can count what
   * the eye STANDS IN, which is inside that window - so it keeps the spread at
   * full: it is the twin of the near field, not of a blade 30 m out. */
  const lenExp =
    realOn() && kind !== GRASS_V1.turf && kind !== GRASS_V1.moss
      ? REAL_V1.grass.shape.lenSpreadExp
      : kind.heightExp;
  out.heightM = lerp(kind.heightMinM, kind.heightMaxM, h[2]! ** lenExp);
  const cell = bladeClump(ix, iz, slot, kind, out);
  out.widthM = out.tussock
    ? lerp(kind.widthMinM, kind.widthMaxM, h[3]!)
    : lerp(kind.carpetWidth[0]!, kind.carpetWidth[1]!, h[3]!);
  out.yaw = g[0]! * Math.PI * 2;
  out.phase = g[1]! * Math.PI * 2;
  out.thin = g[2]!;
  out.curl = k[0]! * 2 - 1;
  out.dry = k[1]!;
  out.dens = k[2]!;
  bladeMossCull(kind, mossBias, out);
  bladeBaseHeight(kind, g, cell, out);
  /* RL2.1 CP2.1: the same per-blade lodge test and length factor as
   * shaders/grass/bladeHeight.glsl `bladeFinalHeight` (salt 21, the .y draw, lodged
   * when it is >= 1 - share), so the census and the cull count the blades the shader
   * draws - one call there yields four values, so the twin reads component 1.
   * Unarmed (live) this is exactly a no-op, which is what keeps the old pin. */
  if (realOn()) {
    const shape = REAL_V1.grass.shape;
    if (grassHash(ix, iz, slot, 21)[1]! >= 1 - shape.lodgeShare) out.heightM *= shape.lodgeLenK;
  }
  return out;
}

/* ------------------------------------------------------------------- telemetry */

/** What the eye is standing in (the near tier of the eye's own patch), after the
 * density rule. The distance share (render/grass/grassLayout.ts) is 1 here by
 * construction - the camera is inside this patch, well within `r0` - so no share
 * test belongs in this count. `params.grass` carries it so the cover gate ("the
 * ground texture is mostly hidden within 20 m") is a number, not only an eye check. */
export interface PatchCensus {
  /** grass density at the patch centre, 0..1 */
  density: number;
  /** blades per square metre that survive both draws */
  bladesPerM2: number;
  /** mean surviving blade height, metres */
  meanHeightM: number;
  /** `bladesPerM2 x mean width`: how many blade-widths of ground one metre of
   * view crosses. ~1 is where the soil stops reading through the field. */
  coverIndex: number;
}

export function censusAt(
  patch: GrassPatch,
  camX: number,
  camZ: number,
  cfg: typeof GRASS_V1,
  kind: GrassKindTuning,
  blades: number,
  out: PatchCensus
): PatchCensus {
  const pm = cfg.patchM;
  const density = sampleBlock(patch.a, cfg.gridN, 0.5, 0.5, A_GRASS);
  const blade: GrassBlade = {
    x: 0,
    z: 0,
    heightM: 0,
    widthM: 0,
    yaw: 0,
    phase: 0,
    curl: 0,
    thin: 0,
    dry: 0,
    dens: 0,
    tussock: false,
    masked: false,
    fieldD: 1
  };
  let kept = 0;
  let hSum = 0;
  let wSum = 0;
  for (let slot = 0; slot < blades; slot++) {
    bladeOf(patch.ix, patch.iz, slot, kind, pm, blade);
    if (blade.masked || blade.dens > density * blade.fieldD) continue;
    kept++;
    hSum += blade.heightM;
    wSum += blade.widthM;
  }
  out.density = density;
  out.bladesPerM2 = kept / (pm * pm);
  out.meanHeightM = kept > 0 ? hSum / kept : 0;
  out.coverIndex = kept > 0 ? (wSum / kept) * out.bladesPerM2 : 0;
  return out;
}
