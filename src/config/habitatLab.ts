/* habitatLab.ts - the HABITAT LAB arm + the plot fade (docs/G13_HABITAT.md 3b, 4 H0).
 * Purpose: `?habitatLab=1` opens the GAME page with vegetation drawn only inside
 * one plot and a smooth fade ring around it, so a habitat composition can be
 * judged against reference/meadow*.jpg without a second renderer. The plot is a
 * NAMED PRESET in config/habitat/labPlots.ts, picked with `?habitatLab=1&plot=<name>`
 * - 3b is a hard rule: composition is data and this meadow is one example.
 *
 * Inputs: the URL (armed once at module load, next to the other lab arms in
 * core/config.ts), then x/z ground positions from the consumers.
 * Outputs: `habitatPlotWeight` (1 inside, 0 beyond the ring), `habitatLabHide`
 * (drop a discrete instance whole), `habitatKeepsPlant` (draw a plant with
 * probability = the weight), `habitatLabPoses` (the cameras for app/poses.ts),
 * `habitatLabFovDeg` (the boot field of view), `activeLabPlot`, and
 * `habitatGrass` (the live grass tuning with the composition's structure on top),
 * `habitatSkirtGrassMul` / `habitatSkirtForbMul` (the ring of taller sward and more
 * flowers a rock wears, over the renderer's own rock field).
 *
 * Invariants:
 * - UNARMED `habitatPlotWeight` returns exactly 1, so consumers multiply
 *   unconditionally and `x * 1` is bit-exact: the shipped world is untouched
 *   (measured, gate cam `worm`: 0.000 % changed vs the pre-lab commit 7f6120f).
 * - the fade is a smoothstep over the ring, NEVER a hard cut (the no-pop rule);
 *   grass and forbs THIN, while a discrete instance (a rock) is dropped whole,
 *   because half a rock is worse than a missing one;
 * - every number lives in config/habitat/labPlots.ts; this file holds no literal
 *   except the math constants 0, 1, 0.5 (3b).
 * How to change safely: presets only - copy a plot in labPlots.ts and re-measure
 * it with tools/hab_plot.mjs, then add the TUNING.md rows. The arm does not need
 * to cross into a worker: the forb bake, the near tiles and the far patch atlas
 * are all main-thread work (verified at the call sites, and by the census in
 * window.__HAB.stats() on the 3060). */
import { pageSearch } from '../core/pageSearch';
import { DEFAULTS } from '../core/config';
import { smoothstep } from '../core/math';
import { MATERIALS_V1 } from './materials';
import { SPLAT_V1 } from './splat';
import type { SplatConfig } from './splatTypes';
import { HABITAT_ASSETS_V1, type HabitatSlot } from './habitat/assets';
import { MEADOW_TRAIL_STYLE } from './habitat/compositions/meadowSlopeTrail';
import { trailCorePlateau, trailGrassMul, trailInfluence } from '../world/habitat/trail';
import { trailForbMulDilated } from '../world/habitat/trailForbGate';
import {
  skirtForbMul,
  skirtGrassMul,
  skirtInfluence,
  type RockDistance,
  type RockSkirtShape
} from '../world/habitat/skirt';
import { HABITAT_COMPOSITIONS } from './habitat/compositions';
import type { HabitatComposition } from '../world/habitat/composition';
import { GRASS_V1, type GrassTuning } from './grass';
import { grassTuningWith } from './habitat/grassBridge';
import { flowerCompositionWithLayers } from './habitat/flowerBridge';
import type { FlowerComposition } from './flowerComposition';
import { trailShapeOf, type TrailPolyline, type TrailShape } from '../world/habitat/trail';
import { trailBBoxHit } from '../world/habitat/trailBBoxCache';
import { trailBayFromStyle } from '../world/habitat/trailBay';
import { LAB_PLOT_DEFAULT, LAB_PLOTS, type HabitatLabPlot } from './habitat/labPlots';
import { labQueryFrom, labSeedFrom } from './habitatLabQuery';
import { activeTrailComposition } from './habitat/trailMode';

let armed = false;
let plotName = LAB_PLOT_DEFAULT;

/** Turn the lab on or off, optionally naming the preset. An unknown name keeps the
 * current plot, so a typo can never open an empty world. */
export function armHabitatLab(on: boolean, name?: string): void {
  armed = on;
  if (on && name && LAB_PLOTS[name]) plotName = name;
}

export function habitatLabOn(): boolean {
  return armed;
}

/** The `?plot=` name the lab opened, as opposed to the plot OBJECT: a worker that
 * has to open the same preset is told the name, not a copy of the table. */
export function habitatLabPlotName(): string {
  return plotName;
}

/** The plot the lab is looking at right now. */
export function activeLabPlot(): HabitatLabPlot {
  return LAB_PLOTS[plotName] ?? LAB_PLOTS[LAB_PLOT_DEFAULT]!;
}

/** 1 inside the plot, 0 outside the fade ring, smoothstep between them. Distance is
 * Chebyshev (max of |dx|, |dz|) so the plot stays the SQUARE it is drawn as. */
export function habitatPlotWeight(x: number, z: number): number {
  if (!armed) return 1;
  const p = activeLabPlot();
  const beyond = Math.max(Math.abs(x - p.centreX), Math.abs(z - p.centreZ)) - p.plotEdgeM;
  if (beyond <= 0) return 1;
  if (beyond >= p.fadeOutM) return 0;
  return 1 - smoothstep(0, p.fadeOutM, beyond);
}

/** A discrete instance (a rock) whose weight has fully faded: drop it. */
export function habitatLabHide(x: number, z: number): boolean {
  return armed && habitatPlotWeight(x, z) <= 0;
}

/** Keep a forb plant with probability = the plot weight at its own spot. The draw
 * is the plant's existing colour jitter mapped -1..1 -> 0..1, so no new random
 * number is consumed and the field stays bit-deterministic. */
export function habitatKeepsPlant(jit: number, x: number, z: number): boolean {
  if (!armed) return true;
  return (jit + 1) * 0.5 <= habitatPlotWeight(x, z);
}

export interface HabitatLabPose {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  timeOfDay: number;
  windMps: number;
}

/** The lab cameras in the shape app/poses.ts wants: each eye sits `eyeM` above the
 * ground measured at its stand, so a re-survey moves one config field. */
export function habitatLabPoses(): Record<string, HabitatLabPose> {
  const p = activeLabPlot();
  return Object.fromEntries(
    Object.entries(p.views).map(([k, v]) => [
      `hab_${k}`,
      {
        x: v.xM,
        z: v.zM,
        y: v.groundY + v.eyeM,
        yaw: v.yawRad,
        pitch: v.pitchRad,
        timeOfDay: p.timeOfDay,
        windMps: p.windMps
      }
    ])
  );
}

/** The vertical field of view a lab boot starts at, clamped to the preset's own
 * bounds; NaN when unarmed so app/App.ts keeps the shipped value. */
export function habitatLabFovDeg(): number {
  if (!armed) return NaN;
  const p = activeLabPlot();
  return Math.min(p.fovMaxDeg, Math.max(p.fovMinDeg, p.bootFovDeg));
}

/** The composition the armed plot wears, or null when the lab is closed; the path-only
 * mode answers through `activeTrailComposition` (habitat/trailMode.ts) instead. A plot
 * names the habitat it was MEASURED with: by default its own name, or `compositionName`
 * when one composition is judged on a second landform (`rockBench` wears `meadowSlope`
 * so H4's ring is measured where the world plants a group). A typo opens nothing
 * rather than an empty plot. */
export function habitatLabComposition(): HabitatComposition | null {
  if (!armed) return null;
  return HABITAT_COMPOSITIONS[activeLabPlot().compositionName ?? plotName] ?? null;
}

let trailCache: TrailShape | null = null;
let trailCacheSeed = Number.NaN;
let trailCacheComp: HabitatComposition | null = null;

/** The world seed the LAB was opened with: the width wobble of the worn path is noise,
 * and noise needs the seed it belongs to. Read from the same URL that arms the lab,
 * defaulting to core/config's own default rather than a copy of it, so `?seed=12` moves
 * the path with the world and a bare URL sits where the shipped world sits. */
export function habitatLabSeed(): number {
  return labSeed;
}

/** The worn path of the armed plot, as the geometry the ground shader and the
 * scatter both read. Cached because the forb bake asks for it per cell. */
export function habitatLabTrail(): TrailShape | null {
  const comp = activeTrailComposition(habitatLabComposition());
  if (!comp) return null;
  const seed = habitatLabSeed();
  /* Keyed on the COMPOSITION as well as the seed: `armHabitatLab` resets neither
   * cache nor module state, so a test (or a GUI preset switch) that arms one plot
   * and then another would otherwise keep the first plot's polyline. */
  if (trailCache && trailCacheSeed === seed && trailCacheComp === comp) return trailCache;
  const t = comp.trail;
  const polys: TrailPolyline[] = [
    t.fadeInM === undefined ? { path: t.path } : { path: t.path, fadeInM: t.fadeInM }
  ];
  for (const c of t.chain ?? []) {
    polys.push(c.fadeOutM === undefined ? { path: c.path } : { path: c.path, fadeOutM: c.fadeOutM });
  }
  trailCache = trailShapeOf(polys, { ...t, bay: trailBayFromStyle(MEADOW_TRAIL_STYLE) }, seed);
  trailCacheSeed = seed;
  trailCacheComp = comp;
  return trailCache;
}

let labSeed = DEFAULTS.seed;

if (typeof window !== 'undefined' && typeof window.location?.search === 'string') {
  const lq = labQueryFrom(pageSearch());
  armHabitatLab(lq.on, lq.name);
  // `labSeedFrom`, not `Number(q.get('seed'))`: the absent case is the common one and
  // `Number(null)` is 0, which silently seeded the lab at 0.
  labSeed = labSeedFrom(pageSearch(), DEFAULTS.seed);
}

/* ---- the worn path's answer at one ground point (docs/G13_HABITAT.md 4 H2) ----
 * The composition names two material SLOTS for the path; these resolve them to
 * rows of the material table once, then answer the two questions every reader
 * asks: what does the rule table say HERE, and how much sward/flowers survive.
 * All three return the shipped answer when no path is armed - the shipped config
 * has no `trail`, `habitatLabComposition()` is null off-lab - so the shipped
 * world reads SPLAT_V1 itself and multiplies by exactly 1. */

/** The path's two rows: table indices, material ids and score bonuses. */
export interface TrailRows {
  dirtRow: number;
  pebbleRow: number;
  dirtId: string;
  pebbleId: string;
  dirtGain: number;
  pebbleGain: number;
}

let trailRows: TrailRows | null = null;
let trailRowsSeed = Number.NaN;

/** The resolved rows, or null: no path, or a path whose slots carry no gain. */
export function habitatTrailRows(): TrailRows | null {
  const seed = habitatLabSeed();
  if (trailRowsSeed === seed) return trailRows;
  trailRowsSeed = seed;
  trailRows = buildTrailRows();
  return trailRows;
}

function buildTrailRows(): TrailRows | null {
  const rules = activeTrailComposition(habitatLabComposition())?.trail;
  if (!rules) return null;
  const rowOf = (slot: string): number => {
    const asset = HABITAT_ASSETS_V1[slot as HabitatSlot];
    return asset ? MATERIALS_V1.findIndex((m) => m.id === asset.model) : -1;
  };
  const dirtRow = rowOf(rules.dirtSlot);
  const pebbleRow = rowOf(rules.pebbleSlot);
  // the gain is the MATERIAL's number (config/materials.ts `rule.trailGain`)
  const gainOf = (row: number): number =>
    row >= 0 ? MATERIALS_V1[row]!.rule.trailGain ?? 0 : 0;
  const dirtGain = gainOf(dirtRow);
  const pebbleGain = gainOf(pebbleRow);
  if (dirtRow < 0 || pebbleRow < 0 || dirtGain <= 0 || pebbleGain <= 0) return null;
  return {
    dirtRow,
    pebbleRow,
    dirtId: MATERIALS_V1[dirtRow]!.id,
    pebbleId: MATERIALS_V1[pebbleRow]!.id,
    dirtGain,
    pebbleGain
  };
}

/** The offset record and the config carrying it: one of each, mutated in place,
 * because the scatter bakes cell by cell and synchronously. */
const trailScoreAdd: Record<string, number> = {};
const trailSplatCfg: SplatConfig = { ...SPLAT_V1, scoreAdd: trailScoreAdd };

/** The rule table as it reads at one ground point: `SPLAT_V1` itself off-path,
 * so an unarmed world and an unarmed read get the shipped object back. The CPU
 * twin of `trailScoreBoost` in shaders/lib/splat.glsl - dirt wins the walked
 * strip (`core`), pebbles the worn margin (`edge`), never both at once. */
export function habitatSplatConfigAt(x: number, z: number): SplatConfig {
  const rows = habitatTrailRows();
  const shape = rows ? habitatLabTrail() : null;
  if (!rows || !shape) return SPLAT_V1;
  if (!trailBBoxHit(shape, x, z)) return SPLAT_V1; // P3g: a box test per texel, not 18 segments
  const inf = trailInfluence(shape, x, z);
  trailScoreAdd[rows.dirtId] = rows.dirtGain * trailCorePlateau(inf.core, MEADOW_TRAIL_STYLE.corePlateauFrac);
  trailScoreAdd[rows.pebbleId] = rows.pebbleGain * inf.edge;
  return trailSplatCfg;
}

/** How much sward survives at one point: 0 in the walked core,
 * `edgeShortFrac` through the margin, 1 off it. */
export function habitatTrailGrassMul(x: number, z: number): number {
  const rules = activeTrailComposition(habitatLabComposition())?.trail;
  const shape = habitatLabTrail();
  if (!rules || !shape || !trailBBoxHit(shape, x, z)) return 1;
  return trailGrassMul(trailInfluence(shape, x, z), rules.coreGrassZero, rules.edgeShortFrac,
    rules.coreKillFrac ?? 1, MEADOW_TRAIL_STYLE.trailKill.rampM, MEADOW_TRAIL_STYLE.trailGraze);
}

/** How many forb seeds the margin carries: 1 off the path, `forbEdgeGain` in the short sward
 * beside it, 0 in the walked tread. RULE (planner 02:00, narrowed 03:38): outside the TREAD -
 * border + kill ramp - the path may only ADD seeds; a hole there is a hole in the field. */
export function habitatTrailForbMul(x: number, z: number): number {
  const rules = activeTrailComposition(habitatLabComposition())?.trail;
  const shape = habitatLabTrail();
  if (!rules || !shape || !trailBBoxHit(shape, x, z)) return 1;
  const inf = trailInfluence(shape, x, z);
  const dil = trailForbMulDilated((px, pz) => trailInfluence(shape, px, pz), x, z, rules.forbEdgeGain, rules.coreKillFrac, rules.forbKillMarginM ?? 0, MEADOW_TRAIL_STYLE.trailKill.rampM, MEADOW_TRAIL_STYLE.trailGraze);
  const bandM = inf.halfM + MEADOW_TRAIL_STYLE.trailKill.rampM; // P3j: the TREAD takes plants; the graze band may not thin the flora.
  return inf.dM > bandM ? Math.max(dil, 1) : dil;
}

/* H4: the ring a rock wears (docs/G13_HABITAT.md 4 H4). The ring has to follow
 * the stones the world PLANTS, so the distance comes from the renderer's own rock
 * field: render/scatter/habitatRockIndex.ts builds it from the same CellScatter
 * the rocks stream from and hands it over once. Until it arrives - and with the
 * lab closed - every reader below is exactly 1, which is the identity for the
 * consumers, so the shipped field cannot notice any of this. */
let rockField: RockDistance | null = null;
let skirtShape: RockSkirtShape | null = null;
let skirtShapeSeed = Number.NaN;

/** The renderer's rock field; null forgets it (a test, or a world rebuild). */
export function setHabitatRockField(field: RockDistance | null): void {
  rockField = field;
  skirtShape = null;
}

/** The composition's ring over that field, or null while there is no field to
 * ring. Built once per plot, like the trail shape above. */
export function habitatLabSkirt(): RockSkirtShape | null {
  const comp = habitatLabComposition();
  if (!comp || !rockField) return null;
  const seed = habitatLabSeed();
  if (skirtShape && skirtShapeSeed === seed) return skirtShape;
  const r = comp.rockSkirt;
  skirtShape = { distance: rockField, ringMinM: r.ringMinM, ringMaxM: r.ringMaxM };
  skirtShapeSeed = seed;
  return skirtShape;
}

/** The sward's height at one point, from the rock ring: exactly 1 with the lab
 * closed, no rock field, or no stone in range; `grassRaiseFrac` taller against
 * the rock, easing out across the ring. */
export function habitatSkirtGrassMul(x: number, z: number): number {
  const rules = habitatLabComposition()?.rockSkirt;
  const shape = habitatLabSkirt();
  if (!rules || !shape || habitatPlotWeight(x, z) <= 0) return 1;
  return skirtGrassMul(skirtInfluence(shape, x, z), rules.grassRaiseFrac);
}

/** The forb density at one point, from the rock ring: 1 off the ring,
 * `flowerGain` times the open-ground density at the stone (the H4 gate: at least
 * 2x the ground away from any rock). */
export function habitatSkirtForbMul(x: number, z: number): number {
  const rules = habitatLabComposition()?.rockSkirt;
  const shape = habitatLabSkirt();
  if (!rules || !shape || habitatPlotWeight(x, z) <= 0) return 1;
  return skirtForbMul(skirtInfluence(shape, x, z), rules.flowerGain);
}

/** The skirt's two GPU numbers (docs/G13_HABITAT.md 4 H4b): how much taller the
 * sward stands at the stone and how far the ground darkens there. BOTH are 0 with
 * the lab closed or no rock field armed, which is the shipped field's identity -
 * the shaders multiply by 1.0 and change nothing. `habitatSkirtGrassMul` above is
 * the CPU twin of `raise`, for anything that bakes rather than draws. */
export function habitatSkirtGains(): { raise: number; soil: number } {
  const rules = habitatLabComposition()?.rockSkirt;
  if (!rules || !habitatLabSkirt()) return { raise: 0, soil: 0 };
  return { raise: rules.grassRaiseFrac, soil: rules.soilDarken };
}

/* H3: the grass tuning WITH the composition's structure on top. GRASS_V1 is
 * never mutated (docs/G13_HABITAT.md 3b) - unarmed this returns GRASS_V1
 * itself, so the shipped field is byte-identical, and armed it is one COPY
 * built once per plot. Every grass consumer that shapes the field asks here
 * (grassSystem.cfg, grassMaterial, nearGrassSystem), which is why the CPU bake
 * twin and the GPU uniforms can never disagree about the tuft scale. */
let grassTuned: GrassTuning | null = null;
let grassTunedSeed = Number.NaN;

/** The tuning every grass consumer reads; the mapping itself is
 * config/habitat/grassBridge.ts, which is what the unit test pins. */
export function habitatGrass(): GrassTuning {
  const comp = habitatLabComposition();
  // P3h (planner 03:00): `?trail=` arms the PATH, not the meadow - the sward stays GRASS_V1.
  if (!comp || !habitatLabOn()) return GRASS_V1;
  if (grassTuned && grassTunedSeed === habitatLabSeed()) return grassTuned;
  const t = grassTuningWith(GRASS_V1, comp.grass, comp.grassOverride);
  grassTuned = t;
  grassTunedSeed = habitatLabSeed();
  return t;
}

/* H5: the forb map WITH the composition's layers on top (docs/G13_HABITAT.md 5).
 * The same argument as the grass block above, in the same shape: the lab MEASURES
 * and TUNES a composition, so the field that draws the meadow has to be placed by
 * that composition, or the gate tool and the player are looking at two documents
 * that describe one meadow differently - which is the drift this project exists to
 * close. Unarmed `habitatLabComposition()` is null and the bridge hands back its
 * argument, the SAME object, so the shipped field keeps the map it has always read
 * and the golden shots stay byte-identical.
 * No cache: the forb system asks once at boot with its own armed copy, and the
 * bridge is three spreads. */

/** The flower map every forb consumer reads; the mapping itself is
 * config/habitat/flowerBridge.ts, which is what the unit test pins. */
export function habitatLabFlower(base: FlowerComposition): FlowerComposition {
  return flowerCompositionWithLayers(base, habitatLabComposition());
}
