/* configArms.ts - grass experiment flags (`?gTuft`, `?gLod`, `?gShell`, `?gShade`,
 * `?gHorizon`, `?gFar`, `?gNear`, `?gTone`, `?gUnder`, `?gNearD`), parsed out of
 * config.ts so the file stays under the line cap.
 *
 * Invariant: the SHIPPED look is the dense sward - gNear 1, gShade 1, gTone 2 -
 * so an ABSENT flag returns that shipped default, not 0; the no-query build is
 * the ship image (the golden baseline). `=0` or junk turns a flag OFF
 * for A/B (junk is always 0 - no URL value can nudge past the shipped look). The
 * not-yet-adopted arms (gTuft, gLod, gShell, gHorizon, gFar, gUnder, gNearD,
 * gCover) still default to 0. `?gTuft` is the one numeric flag: below the fan
 * floor of 8 everything is OFF. */
import { PERF_LOOK_OFF, PERF_LOOK_V1 } from '../config/perfLook';
import { clamp } from './math';

/** The framebuffer scale: `?res=` wins, `?perf=old` restores native (1), and
 * anything else takes the shipped block (config/perfLook.ts). `?res=` takes a
 * scale up to 2 (`0.85`, `1`) or a percentage above that (`85` = 0.85). Lives here
 * so parseConfig stays inside the function-length cap. */
export function resolveRes(raw: number, perf: string | null): number {
  return Number.isFinite(raw)
    ? clamp(raw > 2 ? raw / 100 : raw, 0.5, 2)
    : perf === 'old'
      ? PERF_LOOK_OFF.resScale
      : PERF_LOOK_V1.resScale;
}


/** `?gTuft=K` (tuft fans): below the fan floor of 8 everything is OFF, so a
 * junk value can never alter the golden image. */
function clampTuftK(v: number): number {
  return Number.isFinite(v) && v >= 8 ? Math.min(24, Math.round(v)) : 0;
}
/** `?gLod=1` (row-snap LOD): only the exact flag ON; junk = 0 = golden geometry. */
function clampLodFlag(v: number): number {
  return Number.isFinite(v) && v >= 1 ? 1 : 0;
}
/** `?gNear=K` (near boost): 1 = blades + shell carpet pulled in; 2 = blade
 * boost only (shell band stays at its default) - the cost-split bisect mode. */
function clampNearMode(v: number): number {
  return !Number.isFinite(v) || v < 1 ? 0 : v >= 2 ? 2 : 1;
}
/** `?gTone=K`: 1 = v2 palette pull, 2 = v3 (R -30 %, B up, deeper gaps);
 * junk = 0 = today's palette. */
function clampToneMode(v: number): number {
  return !Number.isFinite(v) || v < 1 ? 0 : v >= 2 ? 2 : 1;
}
/** The experiment flags, spread into `Config` by parseConfig. Config extends
 * this, so the field docs live here once (structure_check dupBlocks). */
export interface Arms {
  /** `?gTuft=<K>` (tuft fans): K stem blades from one root instead of 3
   * (clamped 8..24; 0 = today's look, so golden stays byte-identical). */
  gTuft: number;
  /** `?gLod=1` (row-snap LOD): screen-budget row lattice (bladeLod.glsl); 0 = today. */
  gLod: number;
  /** `?gShell=1` (ground shell): ground parallax tuft shell 12-80 m
   * (groundShell.glsl + grass/shellBake.ts) and the blade field cut at 20 m. */
  gShell: number;
  /** `?gShade=1` (sward shade): canopy shade, density AO, rounder blades, darker floor. */
  gShade: number;
  /** `?gHorizon=1` (horizon cull): skip patches whose top is under a ridge of
   * the coarse macro field (grassHorizon.ts). 0 = today. */
  gHorizon: number;
  /** `?gFar=1` (far shell): the ground shell also runs with the blade-tip
   * STROKE texture and the blade field cut at far.cutM (config/grass/far.ts). */
  gFar: number;
  /** `?gNear=1` (near boost): a VERTEX-shader taper (uNearBoost) grows the
   * near blades taller/wider and pulls straw to leaf mass inside
   * taperNear..taperFar (config/grass/nearBoost.ts). No data rebuild, no
   * ground shell. `=2` parses as a mode but runs identically to 1. */
  gNear: number;
  /** `?gTone=1` (palette pull): deeper shell POM gaps + tint, darker shell tips,
   * darker greener blade albedo (config/grass/tone.ts). 0 = today's palette.
   * `?gTone=2` = v3 pull: R -30 %, B up (B/R was under the refs), deeper gaps. */
  gTone: number;
  /** `?gUnder=1` (near understory): the shell POM carpet stays on under the near
   * band and paints deep green understory instead of soil (no straw). Implies
   * the shell with the band pulled to understory.band (config/grass/understory.ts). */
  gUnder: number;
  /** `?gNearD=1` (near density): bladesNear and all tiers scaled to
   * config/grass/nearDensity.ts slots - static, camera-independent; the
   * full-density disc below ~7 m draws 1/3 more blades per m2. */
  gNearD: number;
  /** `?gCover=1` (grass-cover cost arm, docs/G8_PERF.md L3): in the
   * coverArm.nearM..farM band, where the splat says a pixel is under a grass
   * carpet (gd > coverArm.coverThresh), the ground drops its hex anti-repeat and
   * 3rd/4th splat layers there (groundRules.glsl). 0 = today (flags-off golden). */
  gCover: number;
  /** `?gCrease=1` (blade crease, docs/G7_GRASS_DENSE.md R2): a narrow dark line
   * on the blade axis (config/grass/bladeDetail.ts). 0 = today's flat ribbon. */
  gCrease: number;
  /** `?gSpread=1` (per-blade tone): wider lightness and hue swing across the
   * blades of one sward (config/grass/bladeDetail.ts). 0 = today's spread. */
  gSpread: number;
  /** `?gBack=1` (backlight): an edge-on blade transmits the key in a sun-facing
   * lobe, so backlit silhouettes glow instead of going flat grey. 0 = today. */
  gBack: number;
  /** `?gVein=1` (veins): lengthwise furrows tilt the blade's shading normal,
   * dropped before their pitch aliases. 0 = today. */
  gVein: number;
  /** `?gKink=1` (kink): a smooth sideways arc on the blade axis, so neighbours
   * do not read as copies of one lean. 0 = today. */
  gKink: number;
  /** `?gHair=1` (hairline): a sub-pixel blade draws solid at reduced tone
   * instead of a screen-door row of dots. 0 = today. */
  gHair: number;
  /** `?gCheap=1` (cost arm, docs/G8_PERF.md): inside coverArm.cheapRadiusM, on
   * pixels the splat marks as dense sward (gd > coverArm.cheapCoverThresh), the
   * ground is the stored floor colour only - it prices the ground work the blades
   * hide. 0 = today (flags-off golden). */
  gCheap: number;
  /** `?gTierCut=0.3` (bench only, docs/G8_PERF.md): do not submit this fraction
   * of the patches of the tier named by `gTierCutSlots`, so one tier's triangles
   * per frame can be priced. 0 = off (flags-off golden). */
  gTierCut: number;
  /** the tier `gTierCut` thins, by ladder slot count (default the 12 288 one) */
  gTierCutSlots: number;
  /** `?gThin=0.5` (PT.10a, bench only): multiply the main grass kind's tier slot
   * counts AND bladesNear by f - instance COUNT only, never blade width. distM
   * stays and both numbers scale together, so the tier boundaries and the share
   * floor are unchanged. 1 = off (today's field). */
  gThin: number;
  /** `?gDens=0.6` (PT.10a, bench only): GRASS_V1.densityScale, the shader's
   * in-place keep chain (fragment cost; instance count does not change). 1 = off. */
  gDens: number;
  /** `?flowerLab=1` (docs/G10_FLOWERS.md): draw only the fixed formation of
   * config/flowerLab.ts at its named spot - the placement rule and the cell draw
   * are bypassed, the grass stays. Absent = off, so the shipped world is intact. */
  flowerLab: boolean;
  /** `?flDensity=`, `?flHead=`, `?flDrift=`: multipliers on the meadow
   * composition (config/flowerComposition.ts). Absent, junk or <=0 = null,
   * which means the shipped number stands, so the golden image is untouched. */
  flDensity: number | null;
  flHead: number | null;
  flDrift: number | null;
  /** `?aa=0`: MSAA off on the drawing buffer (a cost A/B - every covered pixel
   * pays for the extra coverage samples and the resolve). Absent = on, the
   * shipped value at medium/high (`render/backend.ts` `useAntialias`). */
  gAA: boolean;
  /** `?gMaxW=0.02` / `?gMaxR=15` / `?gDetailM=20`: the ship-level look switches
   * of config/perfLook.ts (blade width ceiling in metres, blade width:length
   * ceiling as 1:N, and D for the ground-texture near fade). Absent = the
   * shipped block; `=0` restores the pre-switch look, which is what the golden's
   * OFF query runs. */
  gMaxW: number;
  gMaxR: number;
  /** `?gMinPx=1`: scale on the far blade pixel-width floor (config/perfLook.ts). */
  gMinPx: number;
  /** `?gRound=1` / `?gFold=1`: how round a blade's light and colour are across
   * its width (config/perfLook.ts). */
  gRound: number;
  gFold: number;
  /** `?hfov=102.5`: the widest horizontal view in degrees, 0 = off
   * (config/perfLook.ts). */
  hfov: number;
  gDetailM: number;
  /** PT.11 master: `?g11=1` enables the whole meadow LOD chain (level 0..level 3). */
  g11: boolean;
  /** PT.11 level arms (`?g11g0=1` blades 0-30 m, `?g11g1=1` tufts 20-150 m,
   * `?g11g2=1` meadow-patch impostors 120-900 m, `?g11g3=1` far sward 600 m+):
   * each is also on when the master is, and `=0` turns one level off under the
   * master. Absent = off (the shipped world). */
  g11g0: boolean;
  g11g1: boolean;
  g11g2: boolean;
  g11g3: boolean;
  /** `?g11look=0` kill switch for the L1 tuft colour drift (default on). */
  g11look: boolean;
  /** `?gsh=1` (PT.14 far shells): terrain fur shells 60-600 m
   * (render/terrain/terrainShellTsl.ts, config/ground/farShells.ts). 0 = off. */
  gsh: number;
  /** `?gshN=3`: shell layer count (1..8, default FAR_SHELL_V1.shells). */
  gshN: number;
  /** `?gshH=0.25`: shell stack height, metres (0.05..1, default 0.25). */
  gshH: number;
  /** `?gshShadow=0` (PT.14 CP3): kills ALL cheap plant shadows - near root
   *  shade, impostor ground shade, blob shadows (default on). */
  gshShadow: number;
  /** `?gocc=0` (PT.15 CP1b-occ): grass occupancy mask off - blades grow through
   *  ground plants again (default on). */
  gocc: number;
}
/** Parse the arms out of the URL: an absent SHIPPED flag returns its shipped
 * default (the dense sward); `=0` or junk is 0 (the A/B off value). */
export function parseArms(p: URLSearchParams): Arms {
  const arm = (k: string): number => clampLodFlag(Number.parseFloat(p.get(k) ?? ''));
  const armOr = (k: string, dflt: number, clampFn: (v: number) => number): number =>
    p.has(k) ? clampFn(Number.parseFloat(p.get(k) ?? '')) : dflt;
  /** a plain numeric arm with a shipped default: absent or junk = dflt */
  const numOr = (k: string, dflt: number, lo: number, hi: number): number => {
    const v = Number.parseFloat(p.get(k) ?? '');
    return p.has(k) && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
  };
  /** a composition multiplier: absent, junk or <=0 = null = the config number */
  const scaleOr = (k: string, lo: number, hi: number): number | null => {
    const v = Number.parseFloat(p.get(k) ?? '');
    return Number.isFinite(v) && v > 0 ? Math.min(hi, Math.max(lo, v)) : null;
  };
  /** `?perf=old`: every perfLook switch back to its pre-switch value in ONE URL
   * key (docs/TUNING.md, config/perfLook.ts). The per-key values still win, so
   * `?perf=old&gDetailM=40` is a legitimate A/B. */
  const perfOld = p.get('perf') === 'old';
  const off = perfOld ? PERF_LOOK_OFF : PERF_LOOK_V1;
  // PT.11: the master switches every level; a level also switches itself.
  const g11 = p.get('g11') === '1';
  const lvl = (k: string): boolean => p.get(k) === '1' || (g11 && p.get(k) !== '0');
  const g11g0 = lvl('g11g0');
  return {
    gTuft: clampTuftK(Number.parseFloat(p.get('gTuft') ?? '')),
    gLod: arm('gLod'),
    gShell: arm('gShell'),
    gShade: armOr('gShade', 1, clampLodFlag),
    gHorizon: arm('gHorizon'),
    gFar: arm('gFar'),
    gNear: armOr('gNear', 1, clampNearMode),
    gTone: armOr('gTone', 2, clampToneMode),
    gUnder: arm('gUnder'),
    gNearD: arm('gNearD'),
    gCover: arm('gCover'),
    gCrease: arm('gCrease'),
    /* 12-27 user "grass still too similar each other" / "dont make it uniform": the
     * per-blade tone spread, backlight, veins and kink ship ON (plain URL); `?gX=0`
     * keeps each one's old identity arm for A/B pairs. */
    gSpread: armOr('gSpread', 1, clampLodFlag),
    gBack: armOr('gBack', 1, clampLodFlag),
    gVein: armOr('gVein', 1, clampLodFlag),
    gKink: armOr('gKink', 1, clampLodFlag),
    gHair: arm('gHair'),
    gCheap: arm('gCheap'),
    gTierCut: Math.min(0.99, Math.max(0, Number.parseFloat(p.get('gTierCut') ?? '0') || 0)),
    gTierCutSlots: p.has('gTierCutSlots') ? Math.round(Number.parseFloat(p.get('gTierCutSlots') ?? '')) : 12288,
    // PT.11 level 0: gThin 0.5 is the default under g11g0 (the budget levels 1+2 spend);
    // an explicit ?gThin still wins.
    gThin: numOr('gThin', g11g0 ? 0.5 : 1, 0.05, 1),
    gDens: numOr('gDens', 1, 0.05, 1),
    gAA: p.has('aa') ? p.get('aa') !== '0' : off.antialias,
    gMaxW: numOr('gMaxW', off.bladeMaxWidthM, 0, 1),
    gMaxR: numOr('gMaxR', off.bladeMaxRatio, 0, 200),
    gMinPx: numOr('gMinPx', off.bladeMinPxScale, 0, 4),
    gRound: numOr('gRound', off.bladeRoundScale, 0, 2),
    gFold: numOr('gFold', off.bladeFoldScale, 0, 2),
    hfov: numOr('hfov', off.hFovMaxDeg, 0, 170),
    gDetailM: numOr('gDetailM', off.groundDetailM, 0, 400),
    g11, g11g0, g11g1: lvl('g11g1'), g11g2: lvl('g11g2'), g11g3: lvl('g11g3'),
    g11look: p.get('g11look') !== '0',
    gsh: arm('gsh'),
    gshN: Math.round(numOr('gshN', 3, 1, 8)),
    gshH: numOr('gshH', 0.25, 0.05, 1),
    gshShadow: armOr('gshShadow', 1, clampLodFlag),
    gocc: armOr('gocc', 1, clampLodFlag),
    flowerLab: p.get('flowerLab') === '1',
    flDensity: scaleOr('flDensity', 0.1, 4),
    flHead: scaleOr('flHead', 0.3, 3),
    flDrift: scaleOr('flDrift', 0.4, 3),
  };
}
