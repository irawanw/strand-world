/* kills.ts - dev-only shader kill switches for the cost probe.
 * Purpose: price ONE fragment feature inside a megashader without editing it:
 * `?tk=MOSS,STREAK` adds `KILL_MOSS`/`KILL_STREAK` defines to the terrain
 * material and `?gk=ALLFRAG` to the grass material; the matching `#ifdef`
 * blocks in the shaders drop that work. bench/remote/cost_probe.mjs runs the
 * arm list; hide-one-system cannot split a single fragment shader apart.
 * Inputs: window.location.search (read once per material creation at boot); `?rk=` is the
 * realism-mode arm list (docs/realism/README.md 5) and writes KILL_REAL_<NAME>.
 * Outputs: a defines bag for ShaderMaterial - empty for any other URL.
 * Invariants: a production/golden URL never carries `tk=`/`gk=`, the bag is
 * empty, and the compiled program is byte-identical (zero pixel change). Only
 * ALLOWED names become defines; an unknown token is dropped, so a typo shows
 * up as a dead arm (cost delta ~0) and never as a shader-compile failure.
 * How to change safely: add the KILL_ block to the shader FIRST, then list the
 * name here; the shader block must leave the default path untouched when the
 * define is absent. */

import { pageSearch } from '../core/pageSearch';
import { urlParams } from '../core/urlQuery';

/** Terrain fragment features that can be killed (`?tk=<name>[,<name>]`). */
export const TERRAIN_KILLS = [
  'ALLFRAG', // solid colour before any lighting: the fragment's floor cost
  'ALL', // the lighting call only: albedo, normal and (rough, AO) stay computed
  'CLOUD', // cloudShadowAt constant (key dimming by the cloud sheet)
  'VARIANT', // groundSlice shows each layer's own scan: the variant patches and their pivot
  'TRIPX', // triplanar on the X plane only (p.zy): names the dark plane at a bank
  'TRIPY', // triplanar on the ground plane only (p.xz)
  'TRIPZ', // triplanar on the Z plane only (p.xy)
  'FOG', // atmosFog off: the lit colour goes out unhazed
  'SPEC', // sunSpec + skySpec off (viewDir, sheen and roughness stay alive)
  'STRATA',
  'NOHEX', // hex anti-repeat in groundFades (per-cell form instead)
  'NOTRI', // triplanar blend in groundFades
  'LAY2', // layer 3/4 blend weights
  'NOTEX', // splat-texture sampling
  'NORM', // the layer detail fetch (normal + height); albedo stays fetched
  'SRAO', // the layer roughness/AO fetch; albedo and detail stay fetched
  'RULES', // groundRules replaced by a constant pick (blend/lighting unchanged)
  'MICRO', // groundMicro detail
  'BIOME', // groundBiome tint
  'MOSS', // groundMoss (the big understory term)
  'STREAK', // groundFarStreaks
  'TRAILSCAN', // P3j: the scanned tread (uMatTrailScan) off, the frame still computed
  'TRAILNORMAL', // P3l: the scanned tread's normal only, the colour stays
  'TRAILLOOK', // L1: the frame is computed, trailDirtLook is skipped
  'TRAIL', // L1: the path frame is empty (no segment loop, no dirt look) - prices the trail per pixel
  'STANDIN', // CP2.5c: the ground standing in for the canopy past the blade range (both modes)
  'MOTT' // RL2.5c-3: only the baked mottle inside the stand-in (both modes); STANDIN kills all three terms
] as const;

/** Grass fragment features that can be killed (`?gk=<name>[,<name>]`). */
export const GRASS_KILLS = [
  'ALLFRAG' // solid colour right after the dissolve: the blade's floor cost
] as const;

/** Real-mode features that can be killed inside real mode (`?rk=<name>[,<name>]`). The
 * define is KILL_REAL_<NAME>; each feature's shader term is wrapped
 * `#if defined(REAL_X) && !defined(KILL_REAL_X)` (render/shared/realDefines.ts). The list is
 * the whole R1-R9 plan so a feature never invents a name the cost probe does not know.
 * Two of these are CPU-side arms instead: `TREE`/`BUSH` also stop that kind's shadow caster
 * (CP1.4) and `STAGGER` stops the far cascades from alternating (CP1.4b) - a caster and a
 * skipped draw have no term to kill, so `realKilled` reads the same bag for them. `IMPOSTOR`
 * and `PALM` are CPU-side from CP1.5: they name a lod that casts, not a shader. `LIGHT` is
 * CPU-side from CP1.12: it names the boot-time overlay on LIGHT_V1 (`light.ts lightFor()`),
 * which is a tuning object, not a shader term. */
export const REAL_KILLS = [
  'SHADOW', 'VEGSHADOW', 'HORIZON', 'SWARD', 'POST', 'BLOOM', 'GRADE', 'LIGHT',
  // R2.1 CP2.1: the blade-shape VALUES (arch, lodge share/degrees/length).
  'SHAPE',
  /** RL2.13: the blade's TRANSMISSION + SHEEN group - the thin-blade
   * transmission lobe (grass/bladeBacklight.glsl), the blade's own Blinn lobe
   * (`uSpecular` in bladeFragLight) and the CP2.5 tip sheen (grass/bladeSheen.glsl).
   * A DEFINE arm, armed as `REAL_SPEC` by render/grass/grassMaterial.ts, so `?rk=SPEC`
   * compiles all three out at once: the HF bisect (tools/hf_box.py) needs ONE arm over
   * the sparkle, and these three are one material decision (a highlight on a blade).
   * Live compiles the `#else` branch of the same lines, so a live page is
   * byte-identical. */
  'SPEC',
  // R2 CP2.3: the blade albedo STRIP - CPU-side arm: it decides whether the boot
  // bake runs at all, and (from CP2.4) whether the blade shader samples it.
  'STRIP',
  /** RL2.4b: the olive blade tint the user chose (`?rk=TINT` = the pre-olive green). */
  'TINT',
  // R2 RL2.2e (planner 9abdfbb): the arch's TANGENT NORMAL on the blade - a define
  // and a config switch (grass.shape.tangentNormal), default OFF, so the group's
  // ~1.1 ms at c1 is available again without losing the tip-heavy rows.
  'TNORMAL',
  // R2 CP2.5c: the ground's canopy STAND-IN. The mechanism runs in live too (user 09:50),
  // so `?tk=STANDIN` is the arm that compiles it out of both modes; `?rk=STANDIN` pins the
  // real arm's cover to 1, which is the same plate with the term still compiled in.
  'STANDIN',
  'GRASS', 'CARDS', 'PLUME', 'GROUND', 'LITTER', 'COVER', 'POM',
  // R2 FIX.1: the aerial fade. `?rk=AIR` pins `uAir` to 0, which is the pre-FIX.1
  // plate - cards, blades and the parallax shell keep drawing from a plane.
  'AIR',
  // R2 FIX.2: the hairline blade. `?rk=MINPX` pins the coverage compensation off, so the
  // sub-pixel blade is back to a dotted dash at half its pixel (the pre-FIX.2 plate).
  'MINPX',
  // R2 RL2.9c: the streamed-patch arrival fade. `?rk=REVEAL` pins `uGrassRevealS`
  // to 0, i.e. a patch arrives at full strength in its first frame - the pop plate.
  'REVEAL',
  'ROCK', 'STONES', 'TREE', 'BUSH', 'FLOWER', 'ATMOS', 'DOF', 'SSAO',
  'STAGGER', 'IMPOSTOR', 'PALM',
  // RL2.11c (planner 00:03): the three layers the dotted-square bisect still needed. A token
  // missing from this list is a NO-OP arm (killDefines drops it), which is why the planner
  // made "check the boot log shows the define" part of the brief.
  // `SCATTER` discards every fragment of `shaders/scatter.frag.glsl` (the scanned stones);
  // `FORB` discards every fragment of `shaders/forb.frag.glsl` (the forb card pass, not the
  // near-head meshes); `CAUSTICS` is CPU-side - it takes the caustics pass to its white
  // clear (multiplier 1), the same plate as `WATER_V1.caustics.enabled = false`.
  'SCATTER', 'FORB', 'CAUSTICS',
  /** RL2.11e (planner 00:48): `?rk=KEEP` pins every vegetation dissolve to keep 1.0
   * (lib/vegVert.glsl), i.e. no screen-door far fade at all. It is the detector arm for
   * the c1 dotted square: if the square goes with KEEP, the artifact is the pixel-level
   * dither on an instance resting at a mid fade, not the fog and not the cloud sheet
   * (RL2.11d measured 0 px there). */
  'KEEP'
] as const;

/** RP1 (planner RP1 brief, quoting the user 23:10: "use grass dimension on real=0" and
 * "right now there is like dot light random on grass"): the groups a `?real=1` page does NOT arm.
 * One rule decides the list: a group that changes blade GEOMETRY or adds a HIGHLIGHT is off in
 * the real build; a group that only PAINTS what is already drawn stays on.
 * - `SHAPE` the arch, the lodge share/degrees, the length spread and the blade widths — the
 *   "thin long weird grass" the user rejected; killing it puts `GRASS_SHAPE_OFF` (the real=0
 *   dimensions) back, and it takes the blade FORM choice with it (grassKinds.ts).
 * - `TNORMAL` the tangent normal of that arch; it shades a geometry that is now gone.
 * - `MINPX` the hairline-blade coverage compensation (R2 FIX.2): the crisp sub-pixel line the
 *   user called "no crisp" — with it off a blade covers pixels the way live does.
 * - `CARDS` the card hand-over (RL2.9a) - OUT since RP2 (planner 06:45): with it killed the
 *   far blades stay sub-pixel and rasterize as the "very bright random dots" the user sees at
 *   fly height (measured: dots 131->0 px at the top-down cam, 16->0 at cam 2, `?rkon=CARDS`).
 *   Live draws cards at that distance; so does real now.
 * - `SPEC` the transmission lobe + Blinn + tip sheen (RL2.13): the sparkle, and the first
 *   suspect for the "dot light random on grass".
 * - `SWARD` one switch over the sward's transmission lobe, tip sheen AND cavity (CP2.5); the
 *   lobe and the sheen are highlights, and the group has no finer arm — so the cavity dark
 *   goes with them, which is also the direction the shadow complaint asks for.
 * OUT of the list, on purpose: `STRIP` (the baked blade albedo: midrib, veins, browned tip) and
 * `TINT` (the olive tint the user chose) are the COLOUR the user asked to keep — the per-column
 * dots inside STRIP are zeroed at source instead (`GRASS_STRIP_REAL.speckle` = 0). `STANDIN`,
 * `POM`, `AIR`, `REVEAL` shade or fade what is already drawn: they neither reshape a blade nor
 * light one. `GROUND`, `LITTER`, `COVER`, `FLOWER`, `TREE`, `SHADOW`, `LIGHT`, `POST` … are not
 * grass at all.
 * `?rkdef=0` puts every one of them back (the RL2.x plate); `?rk=<NAME>` still kills a group
 * that is NOT in this list, so the two switches coexist on one URL. Applied ONLY when the
 * overlay says so (`realDefaultsArmed()`, config/realism.ts), so a live URL compiles exactly what it compiled
 * before RP1 — the golden gate is the proof. */
/* RP6 (user report, cam -1811.0,-4401.5,67.8,1.8175,-0.84): MINPX left the list. With the
 * hairline arm off, a blade narrower than a pixel goes through the 4x4 screen-door dissolve and draws
 * as a row of pale dots (grass.frag.glsl RL2.13e note) - the 'dot dot dot' thin grass. Measured at
 * the user's pose: isolated 1-px peaks 1036 -> 586 with MINPX on; AIR/REVEAL/TINT/STRIP off ~1000. */
export const REAL_DEFAULT_KILLS = [
  'SHAPE', 'TNORMAL', 'SPEC', 'SWARD'
] as const;

/** Parsed bags are cached per URL (GC1). The per-instance bucket selectors of the
 * streamed kinds ask `realKilled()` thousands of times per frame; parsing the URL on every
 * call measured 3193 ms of `URLSearchParams` in a 5 s CPU profile on the 3060. The cache is
 * keyed by (search, param, prefix) and `allowed` is held by identity in a WeakMap, so a
 * test's inline list can never reuse a module-level list's bag. A different URL recomputes.
 * Bags are frozen: copy before mutating (realDefines.realKillBag does). */
type KillBag = Readonly<Record<string, string>>;
const bagCaches = new WeakMap<readonly string[], Map<string, KillBag>>();

/** Parse `raw` once per URL, then hand out the frozen bag. */
function cachedBag(
  param: string,
  allowed: readonly string[],
  prefix: string,
  parse: (raw: string) => Record<string, string>
): KillBag {
  const search = typeof window === 'undefined' ? '' : pageSearch();
  const key = `${search}\u0000${param}\u0000${prefix}`;
  let byKey = bagCaches.get(allowed);
  if (!byKey) { byKey = new Map(); bagCaches.set(allowed, byKey); }
  let bag = byKey.get(key);
  if (!bag) {
    const raw = urlParams().get(param) ?? '';
    bag = Object.freeze(parse(raw));
    byKey.set(key, bag);
  }
  return bag;
}

/** `?tk=`/`?gk=`/`?rk=` -> `{ <prefix><NAME>: '' }`, filtered to `allowed`. Node (unit
 * tests) has no location: the bag is empty there, as on any clean URL. `prefix` defaults to
 * `KILL_`; the real mode passes `KILL_REAL_` so a real arm cannot collide with a terrain or
 * grass kill on a URL that carries both. */
export function killDefines(
  param: string,
  allowed: readonly string[],
  prefix = 'KILL_'
): KillBag {
  return cachedBag(param, allowed, prefix, (raw) => {
    const out: Record<string, string> = {};
    for (const k of raw.split(',')) {
      const key = k.trim().toUpperCase();
      if ((allowed as readonly string[]).includes(key)) out[`${prefix}${key}`] = '';
    }
    return out;
  });
}

/** The named `?dbg=` views. Numeric ground views (`?dbg=3`) are NOT in here, so the two
 * readers of one URL parameter cannot collide - and any other value compiles every branch
 * out, which is what keeps a debug view from moving a shipped pixel. */
const DBG_VIEWS = ['NAN', 'LITTERATLAS'] as const;

/** `?dbg=<name>` -> `{ REAL_DBG_<NAME>: '' }` for the named post-composite views:
 * - `nan` paints every non-finite HDR pixel magenta (CP1.11d, docs/realism/R1_light_shadow.md):
 *   an 8-bit canvas prints a NaN as code 0, so a broken pixel and a genuinely black one are
 *   indistinguishable on a normal plate, and this view separates them.
 * - `litteratlas` (RL3 CP3.3) draws the baked litter atlas instead of the frame - the only
 *   way to photograph a texture that nothing draws yet.
 * A trailing `=1` is accepted and ignored (`?dbg=litteratlas=1`), which is how the planner
 * writes it in the brief; the numeric ground view is untouched because "3" is not a name. */
export function dbgViewDefines(): KillBag {
  return cachedBag('dbg', DBG_VIEWS, 'REAL_DBG_', (raw) => {
    const out: Record<string, string> = {};
    for (const token of raw.split(',')) {
      const key = (token.split('=')[0] ?? '').trim().toUpperCase();
      if ((DBG_VIEWS as readonly string[]).includes(key)) out[`REAL_DBG_${key}`] = '';
    }
    return out;
  });
}

/** `?rx=GROUND` - the OPT-IN mirror of `?rk=`. RL3.R (user aerial review 11-14) grounds a
 * whole real-mode group: `?real=1` no longer arms it, and this parameter is how you ask for
 * it back to look at it. Same parsing and the same `REAL_KILLS` list as `?rk=`, so one name
 * means one group everywhere and a typo is a dead arm, never a compiled feature. */
export function extraArmed(name: string): boolean {
  return `RX_${name.toUpperCase()}` in killDefines('rx', REAL_KILLS, 'RX_');
}
