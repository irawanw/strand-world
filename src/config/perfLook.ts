/* perfLook.ts - the four ship-level look/perf switches, one value each.
 *
 * Every entry here is ONE feature and ONE line to change; each also has a URL
 * override so a shot or a bench can flip it without a rebuild:
 *   resScale        ?res=1        framebuffer scale (renderer pixel ratio)
 *   antialias       ?aa=1         MSAA on the drawing buffer
 *   bladeMaxWidthM  ?gMaxW=0.02   hard ceiling on a blade's width, metres
 *   bladeMaxRatio   ?gMaxR=15     hard ceiling on width:length as 1:N (0 = off)
 *   bladeMinPxScale ?gMinPx=1     scale on the far blade pixel-width floor
 *   bladeRoundScale ?gRound=1     scale on the across-blade normal roll
 *   bladeFoldScale  ?gFold=1      how much of the across-blade colour shading applies
 *   hFovMaxDeg      ?hfov=102.5   widest horizontal view; wide windows narrow
 *   groundDetailM   ?gDetailM=20  D: ground texture fades to its stored mean
 *                                 across (D, 2D) on grass-covered pixels only
 *
 * OFF values restore the pre-switch look exactly - resScale 1, antialias true,
 * bladeMaxWidthM 0, bladeMaxRatio 0, groundDetailM 0 - and that combination is
 * what the golden run (`tools/golden.mjs --query "res=1&aa=1&gMaxW=0&gMaxR=0&gDetailM=0&hfov=0"`)
 * must score 0.000 % against bench/golden/g95nofold. Each switch is a hard
 * uniform/parameter boundary, so switching costs one number, not a rebuild.
 *
 * Inputs: none. Outputs: PERF_LOOK_V1 (the shipped block) and `perfLook` (the
 * live block, PERF_LOOK_V1 with the URL overrides applied once at boot by App).
 * Invariants: nothing else may widen a blade or re-add ground texture past these
 * limits; the far pixel-width floor (grass minPxWidth) is deliberately NOT
 * covered by these limits - it is a shimmer guard, measured separately.
 * How to change safely: edit one value; re-run the golden with the OFF query to
 * prove the switch still restores the old pixels, then the shots at the poses
 * named in the value's comment. */

export interface PerfLook {
  /** Whole-frame softness: the framebuffer scale. Up = sharper and slower, down =
   * softer and faster (every pass pays pixels^2). Unit: x native. Safe 0.5-1.
   * Read by App (renderer pixel ratio) and `?res=`. */
  readonly resScale: number;
  /** Crawling on blade and wire edges: MSAA on the drawing buffer. Up (true) =
   * clean edges, costlier raster + resolve; only at medium/high quality.
   * Read by render/backend.ts `useAntialias` and `?aa=`. */
  readonly antialias: boolean;
  /** Blade thickness ceiling: no blade is drawn wider than this, at any distance,
   * in any kind or tier. Up = thicker straps, denser-looking sward, more raster.
   * Unit: metres, FULL width. Safe 0-0.05 (0 = off; the carpet tops at 0.02 and
   * the tussock at 0.024). Read by shaders/grass/bladeWidth.glsl (uBladeMax.x). */
  readonly bladeMaxWidthM: number;
  /** Stubby-blade ceiling: width to length, as 1:N. Up (bigger N) = narrower
   * allowed, so wide short blades disappear at every size; tall thin blades are
   * untouched. Unit: ratio denominator. Safe 8-40 (0 = off). Read by
   * shaders/grass/bladeWidth.glsl (uBladeMax.y) on the blade's final length. */
  readonly bladeMaxRatio: number;
  /** Far blade fatness: scales every grass kind's `minPxWidth` floor. Up = far
   * blades stay wider on screen, softer and more solid, more raster; down =
   * thinner, crisper, more shimmer. Unit: x the kind's value. Safe 0.25-2. Read
   * by shaders/grass/bladeWidth.glsl (uMinPxScale). */
  readonly bladeMinPxScale: number;
  /** Ground texture reach D: past D the ground fades to the stored mean of that
   * spot by 2D (a band as wide as D, no step), grass-covered pixels only - rock
   * and bare soil keep their texture. Up = texture reaches further, slower.
   * Unit: metres. Safe 0-100 (0 = off). Read by shaders/ground/groundRules.glsl
   * (uTexNear) with the cover gate from config/grass/coverArm.ts. */
  readonly groundDetailM: number;
  /** Round or flat blades, light: scales the normal roll across a blade (+-31
   * deg at 1). Up = lit like a pipe, down = lit like a flat leaf. Unit: x the
   * built-in roll. Safe 0-1.5. Read by shaders/grass.vert.glsl (uRoundScale). */
  readonly bladeRoundScale: number;
  /** Round or flat blades, colour: how much of the kinds' midribGain to
   * bladeEdgeShade band applies. Up = bright centre, dark edges, more tube; 0 =
   * one colour across the blade. Unit: x. Safe 0-1.5. Read by
   * shaders/grass/bladeFragAlbedo.glsl (uFoldScale). */
  readonly bladeFoldScale: number;
  /** Stretch at the left and right of a wide window: the widest horizontal view.
   * A flat projection stretches the sides by up to 1/cos^2(half this angle). Up =
   * see more to the sides, more stretch; down = less stretch, more zoomed in.
   * The default leaves 16:9 and narrower at the full 70 deg vertical. Unit:
   * degrees. Safe 80-120 (0 = off). Read by App.fitCamera via cappedFovDeg. */
  readonly hFovMaxDeg: number;
}

/** The vertical field of view that keeps a window inside `hFovMaxDeg`: `baseDeg`
 * until the horizontal view would pass the cap, then whatever fits (0 = off). */
export function cappedFovDeg(baseDeg: number, aspect: number, hFovMaxDeg: number): number {
  if (hFovMaxDeg <= 0) return baseDeg;
  const halfH = (hFovMaxDeg * Math.PI) / 360;
  return Math.min(baseDeg, (Math.atan(Math.tan(halfH) / aspect) * 360) / Math.PI);
}

/** the shipped block (11-07, user decisions: 85 % resolution with MSAA and
 * mostly flat blades; 11-06: hard blade limits, ground texture near-only).
 * Clean gate on the 3060 at these values: 59.35 fps mean, 54.89 slowest point,
 * 18 ms worst main+sea. */
export const PERF_LOOK_V1: PerfLook = {
  resScale: 0.85,
  antialias: true,
  bladeMaxWidthM: 0.02,
  bladeMaxRatio: 15,
  bladeMinPxScale: 1,
  bladeRoundScale: 0.25,
  bladeFoldScale: 0.35,
  groundDetailM: 20,
  hFovMaxDeg: 102.5
};

/** the values every OFF query restores (the pre-switch look). */
export const PERF_LOOK_OFF: PerfLook = {
  resScale: 1,
  antialias: true,
  bladeMaxWidthM: 0,
  bladeMaxRatio: 0,
  bladeMinPxScale: 1,
  bladeRoundScale: 1,
  bladeFoldScale: 1,
  groundDetailM: 0,
  hFovMaxDeg: 0
};

/** the live block: read by the materials at construction; App applies the URL
 * overrides to it once, before any system inits. */
export const perfLook: PerfLook = { ...PERF_LOOK_V1 };

/** Apply the parsed URL overrides. Called once at boot, before materials exist. */
export function applyPerfLookOverrides(over: Partial<PerfLook>): void {
  Object.assign(perfLook, over);
}
