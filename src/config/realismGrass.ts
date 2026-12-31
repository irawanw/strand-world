/* realismGrass.ts - the R2 blade-shape group of the realism build (CP2.1).
 *
 * Lives in its own file because `realism.ts` is at the structure cap (400 lines) and every phase
 * appends a group. Inputs: none (pure tuning). Outputs: the numbers `grassKindUniforms.ts` writes
 * into `uArch`/`uLodge` and the CPU twin in `world/scatter/grassBlade.ts bladeOf` reads.
 *
 * How to change safely: `?rk=SHAPE` is the A/B and it cuts BOTH halves - the
 * `REAL_GRASS_SHAPE` define goes away (`grassMaterial.ts` passes
 * `GRASS_SHAPE: realGroupArmed('SHAPE')`) and the arm writes `GRASS_SHAPE_OFF`,
 * where every added shader term is exactly 0, so live is byte-identical twice
 * over (the define, then the arithmetic). Keep the OFF block a true identity when
 * you add a field, and pin the CPU twin in `grassLodge.test.ts`. */
import type { GrassAerialTuning } from './grass/aerial';

/** R2.1 CP2.1: blade shape - a blade arches under its own weight and a share of
 * them lie across. */
export interface GrassShapeTuning {
  /** Tip drop as a fraction of blade length, per-blade hash range. OFF = [0, 0]. Real [0.25, 0.85]. */
  readonly arch: readonly [number, number];
  /** Longer blades arch more: arch *= mix(1 - k, 1 + k, lenFrac). Safe 0-0.8. */
  readonly archLongBias: number;
  /** Fraction of blades lying over. OFF 0. Real 0.14. */
  readonly lodgeShare: number;
  /** Lean of a lodged blade from vertical, degrees [min, max]. Real [65, 88]. */
  readonly lodgeDeg: readonly [number, number];
  /** Lodged blades are the old long ones: length x this. Real 1.2. */
  readonly lodgeLenK: number;
  /** CP2.2 R2: the height fraction where the blade is at its widest. OFF 0 (see
   * `widthRootK`) - with rootK 1 the whole profile is 1 whatever belly says. */
  readonly widthBellyAt: number;
  /** CP2.2 R2: width at the ROOT as a fraction of the population width. OFF 1. */
  readonly widthRootK: number;
  /** CP2.2 R2: the height fraction where the tip pinch starts. OFF 1. */
  readonly widthTipFrom: number;
  /** CP2.2 R2: how deep that pinch gets at the tip (0.7 = a third of the width
   * left at t=1). OFF 0 - the pinch term is then exactly 0. */
  readonly widthTipK: number;
  /** CP2.2 R2: the height exponent real mode uses INSTEAD of the kind's
   * `heightExp` (grass and its near lattice only; turf and moss keep theirs).
   * Lower = more long blades. OFF is the kind's own 1.5, written out so the
   * OFF arm reads as live by value too. */
  readonly lenSpreadExp: number;
  /** CP2.2b R2: the row ladder along the blade, `t_i = 1 - (1 - i/n)^rowTipExp`.
   * The ladder is a POLYLINE of the arch, so where the rows sit decides where the
   * kinks sit. Higher = more rows toward the tip. OFF is unused: the unarmed arm
   * builds the shipped ladders (ROWS_CURVE / ROWS_TURF), not this formula, so live
   * is the old geometry by construction. */
  readonly rowTipExp: number;
  /** CP2.2b R2: rows ADDED to the near ladder (the `kindNear` lattice, ~9.6 m)
   * when it is shorter than `rowMinRows` - the near field is where a blade is big
   * enough to show its elbows. OFF 0 = the shipped 4 rows.
   * RL2.2b2 (planner 07:10): ships at **0**. CP2.2b measured the +2 at +0.75 ms at
   * c1 (5 `walk_fps` pairs, both orders) for +196 608 triangles/frame, and the worm
   * crop still showed the silhouette elbow at 4x - the corner is a row-count limit
   * of the 7-row curved ladder, not something 2 rows on the near tier can fix. The
   * tip-heavy SPACING stays (free), so the near lattice is re-spaced, not grown. */
  readonly rowNearExtra: number;
  /** CP2.2b R2: the row count under which the near ladder earns the extra rows.
   * OFF 0 so the rule cannot fire unarmed. */
  readonly rowMinRows: number;
  /** RL2.2e (planner 9abdfbb): tilt the shading normal onto the arch's tangent
   * (define `REAL_GRASS_TNORMAL`, kill `?rk=TNORMAL`). **Shipped true** (planner
   * 08:25, reversing its own 07:55 brief after RL2.2e measured it): OFF bought back
   * ~0 ms (shape group +1.164 mean / +1.031 median without the normal, vs +1.146 /
   * +1.216 with it - inside the busy-box spread) and cost 29.9 % of the worm frame
   * and 47.7 % at g5. So the term is free and the look is not: an arched blade that
   * lights as an upright face is the difference. Keep the switch and `?rk=TNORMAL` -
   * with the default ON they are the one-build A/B for the normal alone.
   * A boolean, not a gain: this is a compiled-in or compiled-out term, never a mix. */
  readonly tangentNormal: boolean;
}

/** The OFF arm: both added shader terms are 0 and the lean mix is a no-op. */
export const GRASS_SHAPE_OFF: GrassShapeTuning = {
  arch: [0, 0],
  archLongBias: 0,
  lodgeShare: 0,
  lodgeDeg: [65, 88],
  lodgeLenK: 1,
  widthBellyAt: 0,
  widthRootK: 1,
  widthTipFrom: 1,
  widthTipK: 0,
  // = GRASS_KIND.heightExp (config/grass/kindGrass.ts)
  lenSpreadExp: 1.5,
  // the unarmed arm never reads these: it builds ROWS_CURVE / ROWS_TURF, so the
  // shipped ladders are the OFF arm by construction, not by this value.
  rowTipExp: 1,
  rowNearExtra: 0,
  rowMinRows: 0,
  tangentNormal: false
};

/** The real arm (the brief's row in docs/realism/R2_grass.md CP2.1): every
 * blade's tip hangs 25-85 % of its own length below the top (long blades more),
 * and 14 % of them lie across at 65-88 deg from vertical, 1.2 x as long - the
 * long ones are the lodged ones, which is what keeps a tall blade readable after
 * it is on the ground. */
export const GRASS_SHAPE_REAL: GrassShapeTuning = {
  // RL2.1b: 0.25-0.85 laid most blades flat (tip moved 85 % of the height sideways);
  // the refs' meadow arches, it does not lie down - only lodgeShare lies across.
  arch: [0.08, 0.4],
  archLongBias: 0.5,
  lodgeShare: 0.14,
  lodgeDeg: [65, 88],
  lodgeLenK: 1.2,
  widthBellyAt: 0.35,
  widthRootK: 0.6,
  widthTipFrom: 0.78,
  widthTipK: 0.7,
  // the kind's 1.5 -> 1.1: pow(h, 1.1) > pow(h, 1.5) for every h under 1, so the
  // same hashes hand out more long blades and the median lifts
  lenSpreadExp: 1.1,
  // CP2.2b: the shipped ROWS_CURVE is already tip-heavy (0/.3/.55/.72/.85/.94/1);
  // 1.6 is the brief's smoother version of it. The near lattice keeps its 4 rows
  // (RL2.2b2: the +2 cost +0.75 ms at c1 and did not remove the elbow) but is
  // re-spaced by the same exponent, so the tip half of every near blade gets the
  // bands it was missing.
  rowTipExp: 1.6,
  rowNearExtra: 0,
  rowMinRows: 6,
  tangentNormal: true
};

/** CP2.3 R2: the blade's albedo strip - the surface detail ONE blade carries,
 * baked once into a 256x32 texture at boot (shaders/bladeStripBake.frag.glsl).
 * Everything here is a GAIN or a MASK boundary, never a colour: the strip may
 * change a blade's value along its length, not its hue (the sward's G/R gate is
 * CP2.4's, and the user's "KEEP THE CURRENT COLOUR" rule holds the hue). */
export interface GrassStripTuning {
  /** Half-width of the midrib, in `v` (the across-blade axis of the strip). */
  readonly midribW: number;
  /** Luminance gain ON the midrib (1 = invisible). A rib catches light: > 1. */
  readonly midribLight: number;
  /** Vein count per side of the rib. Capped by the bake shader's loop bound. */
  readonly veins: number;
  /** Luminance gain ON a vein (1 = invisible). Veins sit in the shade: < 1. */
  readonly veinDark: number;
  /** Half-width of one vein, in `v`. */
  readonly veinW: number;
  /** Where the browning starts, as a fraction up the blade (1 = no browning). */
  readonly tipBrownFrom: number;
  /** How far the browned edge wanders per column, so tips are not cut level. */
  readonly tipBrownRagged: number;
  /** Where the yellowed root ends, as a fraction up the blade (0 = none). */
  readonly rootYellowTo: number;
  /** Per-column luminance noise amplitude, baked in (0 = flat columns). */
  readonly speckle: number;
  /** The group's switch: 0 = OFF (the bake never runs, the shader reads a 1x1
   * identity texel), 1 = real. From CP2.4 it also gates the SAMPLING, so 0 is a
   * bit-exact A/B of the whole feature (`?rk=STRIP`). */
  readonly strength: number;
  /** CP2.4: the dead-tip colour, LINEAR (the shader works in linear light and the
   * post pass does the sRGB encode). Applied as a hue replacement that keeps the
   * blade's own value pattern - see `tipBrownK`. */
  readonly tipBrown: readonly [number, number, number];
  /** CP2.4: how much the brown is DARKENED, because a dead tip reflects less than
   * the living blade it replaces (1 = the flat brown, 0.7 = the brief's). */
  readonly tipBrownK: number;
  /** CP2.4: the root tint, a per-channel GAIN on the blade's own colour (not a
   * replacement): yellow at the base is a shift toward red, not a new pigment. */
  readonly rootYellow: readonly [number, number, number];
  /** CP2.4: how much of that root gain the baked root mask applies. */
  readonly rootYellowK: number;
}

export const GRASS_STRIP_OFF: GrassStripTuning = {
  midribW: 0.08,
  midribLight: 1.12,
  veins: 4,
  veinDark: 0.9,
  veinW: 0.025,
  tipBrownFrom: 0.9,
  tipBrownRagged: 0.04,
  rootYellowTo: 0.3,
  speckle: 0.06,
  strength: 0,
  tipBrown: [0.55, 0.42, 0.22],
  tipBrownK: 0.7,
  rootYellow: [1.05, 1.0, 0.85],
  rootYellowK: 1
};

export const GRASS_STRIP_REAL: GrassStripTuning = {
  midribW: 0.08,
  midribLight: 1.12,
  veins: 4,
  veinDark: 0.9,
  veinW: 0.025,
  tipBrownFrom: 0.9,
  tipBrownRagged: 0.04,
  rootYellowTo: 0.3,
  speckle: 0, // RP1 (planner RP1 brief; user 23:10): "right now there is like dot light random on grass" — this per-column luminance noise is one of those dots, so it dies at source: flat columns, every other number kept. STRIP stays ON (it is the blade's colour; arm = `?rk=STRIP`); `?rkdef=0` does NOT restore speckle (a value, not an arm).
  strength: 1,
  tipBrown: [0.55, 0.42, 0.22],
  tipBrownK: 0.7,
  rootYellow: [1.05, 1.0, 0.85],
  rootYellowK: 1
};

/** CP1.7's sward cavity, RE-PARENTED by CP2.5 (planner `d1bffc7` brief: "the `sward`
 * group of CP1.7 moves here unchanged (one owner)"). A meadow is a volume with an opening
 * at the top: the tips see the sky, the interior sees its neighbours. The live look
 * flattened that (near-box luminance p2 45 / p50 100 at c1 - a carpet, not a volume), so
 * these five numbers deepen the BOTTOM while `ambientUpBias` is the only one that touches
 * the top, which is what keeps p98 (the lit tips) out of the dark. They are uniform VALUES,
 * not only a define: the CPU side reads the same arm (`realGroupArmed('SWARD')`, the
 * switch this group kept when it moved - `REAL_SWARD`/`KILL_REAL_SWARD` are the compiled
 * half, see render/shared/realDefines.ts). */
export interface SwardCavityTuning {
  /** Blade root AO (0 = black roots). Live uses the kind's value: 0.45 grass/turf/near,
   * 0.55 moss. Lower = the base of the blade sits in a deeper hole. */
  readonly rootAo: number;
  /** In-sward AO floor at full cover density (`uDensDark`), a MULTIPLIER on the blade's AO,
   * so lower is darker - the live value is 0.35, the real value 0.25 (CP1.7b: the brief's
   * 0.55 was the inverted reading of this term and lightened the sward instead). */
  readonly densDark: number;
  /** Ground floor under grass cover > 0.6: multiply by this. 1 = off (the live value, and
   * since RL2.5c-1 the REAL value too - see the ladder on `GRASS_LIGHT_REAL.cavity`). */
  readonly floorDark: number;
  /** Canopy-field key dimming scale where cascades reach the blades. 0: the cascades shade
   * real crowns; the field is noise, not trees, and darkened meadow (grassMaterial swardShade). */
  readonly canopyUnderShadow: number;
  /** The blade's ambient up-bias k in `normalize(n + (0,k,0))`; live 1.5, lower = darker
   * interior. THE ONLY knob that moves the tips: if p98 falls under 150, raise this back. */
  readonly ambientUpBias: number;
}

/** CP2.5 (docs/realism/R2_grass.md CP2.5): the sward's LIGHT, one group. Transmission
 * (the sun through a blade), the tip sheen, and the cavity darkness CP1.7 began - the
 * three together because they trade against each other: transmission and sheen are the
 * only terms that lift p98 (the lit tips) while the cavity is what pulls p2 and p50 down,
 * and a brief that prices them apart gets a sward that is either glowing or flat.
 * The switch is the CP1.7 group's own `?rk=SWARD`: the OFF arm is the live `uBack` triple
 * from the blade's own look, no sheen and no tint, so a live page is bit-identical. */
export interface GrassLightTuning {
  /** The transmission lobe's exponent on `dot(viewDir, -uKeyDir)`: how tightly the glow
   * is bound to looking at the sun. Live look carries 2; 3 is a narrower sun-glow. */
  readonly backLobeExp: number;
  /** The transmission lobe's gain (`uBack.y`). 0 returns black - the arm off, and an
   * exact identity add (shaders/grass/bladeBacklight.glsl). Live look carries 0.45. */
  readonly backGain: number;
  /** How much of the glow is the tip's (`mix(1.0, up, .)`). Live look carries 0.4. */
  readonly backTipShare: number;
  /** The tip sheen's gain (`uSheen.x`). 0 = the term is an identity add, which is the
   * live arm; the blade keeps its own `uSpecular` lobe either way. */
  readonly sheenGain: number;
  /** The tip sheen's Blinn exponent (`uSheen.y`): 24 is tighter than the blade's own
   * specular lobe (22), so the two do not merge into one flat highlight. */
  readonly sheenExp: number;
  /** What the transmitted key is tinted by (linear). A blade is a green filter: the
   * light that gets through is greener and yellower than the light that hit it. */
  readonly transmitTint: readonly [number, number, number];
  /** CP1.7's cavity, unchanged, under this group (one owner for the interior dark). */
  readonly cavity: SwardCavityTuning;
}

export const GRASS_LIGHT_REAL: GrassLightTuning = {
  backLobeExp: 3.0, backGain: 0.9, backTipShare: 0.7,
  sheenGain: 0.12, sheenExp: 24,
  transmitTint: [0.9, 1.05, 0.6],
  // CP1.7 (planner 15:20 brief), then CP1.7b: `densDark` 0.55 -> 0.25, because the term
  // `ao *= mix(1.0, uDensDark, vDens)` is a MULTIPLIER, so 0.55 was LIGHTER than the live
  // 0.35 - the group's biggest lever had been pulling the wrong way.
  //
  // RL2.5c-1 (docs/realism/R2_grass.md CP2.5c-R): `floorDark` 0.45 -> 1 (OFF). The gate is
  // the near-sward luminance ratio real/live >= 0.70 at h1 (the 7-10 m band, x 500-1100,
  // live 76.7), and the sweep put the whole cavity stack against that band, one fresh build
  // per arm, h1 real:
  //   floorDark 0.45 -> 39.9 (0.52)   0.60 -> 43.7 (0.57)   0.75 -> 47.5 (0.62)
  //   floorDark 0.90 -> 51.2 (0.67)   1.00 -> 53.7 (0.70)   PASS
  //   densDark 0.40 -> 39.9 (0.52)   canopyUnderShadow 0.5 -> 39.9 (0.52)
  //   ambientUpBias 1.5 -> 47.5 (0.62, = floorDark alone)   rootAo 0.5 -> 48.0 (0.63)
  // `floorDark` is the only one of the five that reaches that band, and since CP2.5c it is
  // cover-scaled (lib/bladeCover.glsl), so it darkens ground only where blades are drawn:
  // the far band moved 58.0 -> 60.6 (+4 %) while the near band moved +35 %. The other four
  // are inert there because at h1 nothing shades the sward from above (`vDens` ~0 kills
  // `uDensDark` and the canopy term) and `uAmbUp`/`uRootAo` act on the blade, whose median
  // blade is key-lit - CP2.5's "p50 is not an AO problem", measured again. The dark green the
  // user reported was the FLOOR under the sward, not the blades: real sat at 0.52 of live.
  //
  // RL2 FIX.2 step 1 (docs/realism/R2_FIX.md): the gate is the near-box FLOOR - c1 real y
  // 400-810 read luminance p2 5.6 against the references' 9-13 (live 45.9), m1 9.9. Probed on
  // one fresh build per arm (tools/fix2_probe.sh, c1 real, README 1.1 box):
  //   ?rk=GRADE p2 9.6   ?rk=VEGSHADOW 6.4   ?rk=SSAO 5.5   (?rk=SHADOW: 2 programs fail to
  //   link, logged)   cavity rootAo 0.3 -> 0.45 (live's own value): p2 5.5, p50 71.3 -> 70.0.
  // So the dark tail is the grade's pivot contrast, and NO cavity dial reaches it: `rootAo`
  // lifts the median (the key-lit blade CP2.5 measured) and leaves the floor where it was.
  // The grade is R1's accepted look and FIX.2 does not own it - reported, not tuned.
  // The one dial that does own a dark floor is `floorDark`, and CP2.5c-1 above pins it at OFF
  // against the user's own "dark green" complaint, so it stays OFF too.
  cavity: { rootAo: 0.3, densDark: 0.25, floorDark: 1.0, canopyUnderShadow: 0, ambientUpBias: 1.2 }
};

/** The OFF arm's identity for the three NEW terms. The `uBack` triple is NOT here on
 * purpose: its live values belong to the blade kind's own look (config/grass/bladeDetail.ts
 * `backPow`/`backGain`/`backTip`), which config/realismGrass.ts does not own, so
 * render/grass/grassMaterial.ts reads them from the look it is building the material with. */
export const GRASS_LIGHT_OFF = { sheenGain: 0, sheenExp: 1, transmitTint: [1, 1, 1] } as const;

/** RL2.4b (user 09:40 chose OLIVE from the CP2.4b pair; first shot as planner `d1bffc7`'s proposal): a real-only blade albedo tint that
 * pulls the c1 near box from G/R 1.55 (m1 measures 1.74) toward the refs' 1.20-1.40 AT EQUAL
 * LUMINANCE. The shader mixes the blade's own colour toward `tintToward` and then
 * restores each pixel's own luminance, so the field cannot brighten or dim - only
 * warm. `tintK` 0 is the identity and the shipped state.
 * THIS IS NOT A SHIPPED LOOK: the sward's hue belongs to the user ("keep the
 * colour"), so the numbers exist to shoot one proposal pair, then go away. */
export interface GrassColorTuning {
  /** Per-channel multiplier the blade colour is mixed toward (linear). */
  readonly tintToward: readonly [number, number, number];
  /** How much of that tint the blade takes (0 = identity, 1 = the full tint). */
  readonly tintK: number;
}

export const GRASS_COLOR_OFF: GrassColorTuning = { tintToward: [1, 1, 1], tintK: 0 };

/** The proposal's numbers: the linear ratio G/R is 0.985 / 1.3 = 0.758, and on this
 * field the sRGB encode compresses a channel ratio by an exponent of about 0.64 (the
 * first try, (1.5, 0.78, 0.9) = ratio 0.52, measured x 0.66 on the plate, not the
 * 0.73 a plain 1/2.2 would predict) - so c1's near box should read 1.55 -> ~1.30 and
 * m1's 1.74 -> ~1.46. The gains were also picked so the weighted linear AND encoded
 * luminance factors both sit at ~1.00, which is what "at equal luminance" means here. */
export const GRASS_COLOR_REAL: GrassColorTuning = { tintToward: [1.3, 0.985, 0.95], tintK: 1 };

/** RL2.8 CP2.8: the CLUMP CARD ATLAS's BAKE numbers only.
 * A card is a 2-crossed-quad billboard of a 0.6 m clump, drawn from a boot-baked
 * atlas (render/grass/clumpCardAtlas.ts) instead of blades, once the blade field has
 * thinned too much to hold the sward (CP2.9a turns that on with `enabled`/`startM`).
 * These numbers describe the PICTURE in the atlas, not when it is used, so they are
 * not a look switch and need no `_OFF` twin: `?rk=CARDS` skips the bake entirely. */
export interface GrassCardsTuning {
  /** Clump variants per atlas (each its own blade hash salt, so four silhouettes). */
  readonly variants: number;
  /** Views per variant: azimuth 0 and 90 deg, looking horizontally at the clump. */
  readonly views: number;
  /** One cell's edge in texels (the card's source resolution). */
  readonly cellPx: number;
  /** The square atlas's edge in texels (1024 = 4 cells of 256 across). */
  readonly atlasPx: number;
  /** The square of sward one cell photographs, metres (also the card's width). */
  readonly patchWM: number;
  /** `clumpHMax`: the bake frame's height AND the tallest clump a card may draw, m. */
  readonly heightMaxM: number;
  /** Boot budget for the whole bake, ms. Over it the boot print warns (Recipe K). */
  readonly bakeBudgetMs: number;
  /** CP2.9a: the card pass exists at all (real-only; `?rk=CARDS` also skips it). */
  readonly enabled: boolean;
  /** Hand-over: blades cut, cards in, between startM and fullM (dithered). */
  readonly startM: number;
  readonly fullM: number;
  /** Cards end at endM, fading out over the last endFadeM metres. */
  readonly endM: number;
  readonly endFadeM: number;
  /** Clumps per square metre on the patch grid (the brief's 1.6). */
  readonly clumpsPerM2: number;
  /** One crossed quad's width, metres (the baked square is patchWM wide). */
  readonly cardWM: number;
  /** Clump height = heightMaxM * mix(heightK[0], heightK[1], hash). */
  readonly heightK: readonly [number, number];
  /** Card wind gain on the blade law (CP2.9b tunes it; 1.0 = the blades' own). */
  readonly windK: number;
}

/** The CHECKER 21:00 fallback cut of the brief's numbers: the 2048/512 bake measured 82 ms draw +
 * 17 ms read-back on the 3060 (fill-bound), so cells are 256 px in a 1024² RGBA16F atlas - 4x less
 * fill and read-back, same 4x2 used cells (8 of 16), each a 0.6 x 0.6 m patch framed 0.9 m tall. */
export const GRASS_CARDS_REAL: GrassCardsTuning = {
  variants: 4,
  views: 2,
  cellPx: 256,
  atlasPx: 1024,
  patchWM: 0.6,
  heightMaxM: 0.9,
  bakeBudgetMs: 60,
  enabled: true,
  startM: 12,
  /* CP2.9b pop gate: the hand-over is a ramp, not a step. RL2 measured the width - 22 -> 34 m moved
   * the aer1 plate 1 code (a wider ramp hands back sub-pixel blades at 22-34 m) and the card mass's
   * own brightness (grassCard.frag pull 0.6 -> 0.85) 0.89: the fly-cam circle is neither (FIX.1b). */
  fullM: 22,
  endM: 40,
  endFadeM: 10,
  clumpsPerM2: 1.2,
  cardWM: 0.65,  // CP2.9b: 0.5 tried (ruling 23:04) - pop unchanged (14), density gate needs 0.65
  heightK: [0.8, 1.15],
  windK: 1.0
};

export interface GrassTuning {
  readonly shape: GrassShapeTuning;
  readonly strip: GrassStripTuning;
  readonly color: GrassColorTuning;
  /** CP2.5: transmission, the tip sheen and CP1.7's cavity - one group, one switch. */
  readonly light: GrassLightTuning;
  /** RL2.8 CP2.8: the clump card atlas's bake numbers (no look switch yet). */
  readonly cards: GrassCardsTuning;
  /** FIX.1c: what colour the ground wears above the aerial fade (config/grass/aerial.ts). */
  readonly aerial: GrassAerialTuning;
}

/** R-S1 (realism plan step 3, "dark hollows at tuft bases"): the sward shades ITSELF from
 * the sun. A blade point at height fraction `up` sits under (1 - up) of the sward's leaf
 * layer; the sun crosses that layer along a path 1/sin(elevation) longer, so the KEY
 * (direct, translucency, sheen) is multiplied by exp(-sigma * (1 - up) / max(sunY, minSunY)).
 * sigma 0.6: at noon (sunY 0.82) a root keeps 48 % of the sun, mid-blade 69 %; at 8:40
 * (sunY 0.53) 32 % / 57 % (0.8 cut the near p50 by 31 % at 8:40 - too dark overall). The ambient keeps its own root AO (cavity.rootAo). 0 = off. */
export const SWARD_SELF_SHADOW = { sigma: 0.6, minSunY: 0.2 } as const;
