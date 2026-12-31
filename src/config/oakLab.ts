/* oakLab.ts - the OAK1 LAB's rows: the crown LIGHT (L3) and the crown SHAPE (L6)
 * of the lab's oak (docs/arch/OAK1_BRIEF.md).
 *
 * LAB ONLY. Nothing in the game reads this file: `heroSystem.createHeroMaterials`
 * takes a crown row as its LAST, optional argument, the game calls it without one and
 * gets `HERO_PLANT_CROWN` below, which is the identity - the exact numbers the hero
 * plant has shipped with; `heroAssets.loadHeroAssets` does the same trick with a
 * SHAPE row. `treelab.html` is the only caller that passes `OAK_LAB_V1`/`OAK_LAB_SHAPE`.
 * That is why the golden can stay byte-identical while the lab's oak is retuned, and
 * `oakLab.test.ts` is what pins it.
 *
 * The three crown terms are the ones the geometry already carries, not new physics:
 *  - `leafAo`  the (interior, shell) ambient-occlusion pair the fragment mixes by
 *              `vDepth` (0 at the crown centre, 1 at the shell) - the depth lever.
 *  - `crown`   (interiorDark, selfShadow, sunClump, rakeRelief), all measured in
 *              heroShade.glsl: interiorDark deepens the inside of the crown beyond the
 *              AO pair, selfShadow darkens the side facing away from the sun using the
 *              dome normal the crown pass bakes (70 % crown-radial, mergeParts.ts),
 *              sunClump adds key light back onto the OUTER leaves that face the sun,
 *              rakeRelief takes both darkenings back when the sun is low and rakes the
 *              crown instead of shining through it. Zeroes mean "off", and the shader
 *              returns before touching the colour.
 *  - `gain`/`sat`/`thickness` the existing leaf albedo gain, its saturation partner,
 *              and the back-light lobe weight (`uHero.z`).
 * How to change safely: this file may only ever grow numbers the LAB uses. A value that
 * should reach the game belongs in `hero.ts` (hero plant) or `scatter.ts` (grove), and
 * then it must be re-reviewed with the golden, not slipped in here. */
import { HERO_V1 } from './hero';
import type { HeroShapeRow } from '../render/scatter/heroPresetJson';
import oakLabPresetRaw from '../assets/hero/oak_lab.json?raw';
/** One crown-light setup for a hero material. See the header for each term. */
export interface OakCrown {
  readonly leafAo: readonly [number, number];
  /** (interiorDark, selfShadow, sunClump, rakeRelief). The two darkenings and the
   * relief are strengths in [0, 1]; `sunClump` is a MULTIPLIER on already-lit outer
   * leaves, so it is allowed past 1 (the lab runs it at 2.7 = up to 3.7x). */
  readonly crown: readonly [number, number, number, number];
  readonly gain: number;
  readonly sat: number;
  readonly thickness: number;
}

/** What `createHeroMaterials` uses when the caller passes nothing: the shipped hero
 * plant, term for term - AO (0.6, 1.0), no extra crown terms, no gain, and the
 * thickness `HERO_V1` already carries. Changing a number here changes `?hero=1`. */
export const HERO_PLANT_CROWN: OakCrown = {
  leafAo: [0.6, 1.0],
  crown: [0, 0, 0, 0],
  gain: 1,
  sat: 1,
  thickness: HERO_V1.leaf.thickness
};

/** The lab's oak (L3). Targets: crown/ground 0.41-0.65 AND a wide crown -
 * `full` p10 <= 15 / p90 >= 125, `field` p10 <= 21 / p90 >= 95. Tuned with
 * tools/oak_luma.py on the pair shots; the numbers are in docs/arch/P2_REPORT.md.
 *
 * Why these four numbers and not a brightness (l3b..l3o, tools/oak_luma.py):
 * - `leafAo` 0.5/1.3 widens the AO pair the crown already mixes by depth. Pushing the
 *   interior further than this darkens the shell with it (at 0.4 the small-card crown
 *   lost its bright decile too), so the rest of the range comes from the terms below.
 * - `interiorDark` 1.5 past 1 = a core that reaches black. It is spent only inside the
 *   inner three quarters AND on leaves not facing the sun, which is what keeps p90 up
 *   while p10 falls (25.1 -> 12.7 in `full` at L3, 5.9 now). Up from L3's 1.1 because
 *   the L6 twig cloud has a real interior to darken - ref12's crown is near-black
 *   inside with the light only on the clumps - and down from the 1.9 tried first, which
 *   took the whole crown to a silhouette blob (ratio 0.386, under the band).
 * - `selfShadow` 0.65 gives the crown a far side, which AO has no way to know (L3:
 *   0.45, on a crown that had no far side worth shading).
 * - `sunClump` 4.2 puts the key back on the outer leaves facing the sun. It is a
 *   multiplier, so it lifts the clumps and leaves the interior where it was. Up from
 *   2.7 because L6's cards are 0.25 m instead of 0.47 m and each catches less: with
 *   L3's 2.7 on the new shape `field` p90 was 79.4, under its 95.
 * - `rakeRelief` 0.4 exists because the refs disagree with the two darkenings at LOW
 *   sun: ref9 (17.2 h) is 0.65 crown/ground with p10 21, while the terms alone drove
 *   ours to 0.464 with p10 4.9 - a raking sun travels along the leaf layers and lights
 *   what a steep sun cannot. Down from L3's 0.65 because the L6 crown is 13 m wide and
 *   shades its own ground in that same view, so the buyback has to be smaller or
 *   crown/ground leaves the top of the band (0.77 measured at the wide-card shape).
 * `gain` stays 1: the brief's target is a wider range at the SAME mean, and a gain
 * moves the mean and leaves the crown flat. This row is SHAPE-COUPLED - the same
 * numbers on a different tree measure differently - so `tools/oak_luma.py` runs on the
 * pair shots after every shape change, and `oakLab.test.ts` pins the row. */
export const OAK_LAB_V1: OakCrown = {
  leafAo: [0.5, 1.3],
  // crown.z (heroCrownSun clump gain) 1.35: the /preview/ oak's value (the user picked its shading).
  crown: [1.2, 0.65, 1.35, 0.4],
  gain: 0.96,
  sat: 1.05,
  thickness: HERO_V1.leaf.thickness
};

/** The lab's oak SHAPE (L3 was light; L6 is shape - planner 20:35 "the pictures show
 * SHAPE is now the biggest gap: stringy fishbone sprays, no crown mass, thin straight
 * trunk", then 21:00 "ENGLISH OAK: follow ref10/ref11/ref12 + ref1/ref8 for shape").
 * It is a ROW of ez-tree values - `src/assets/hero/oak_lab.json`, grown by
 * `loadHeroAssets` through the same `presetFromJson` + `applyPreset` the game's hero
 * oak uses - so a shape change is an edit of that JSON, never of the grower.
 *
 * The row, against the shipped `oak_medium` row. Every measurement below is from
 * `tools/oak_shape_probe.mjs`, which grows a row headless in 0.3 s and prints the box;
 * the row measures H 12.9 m, crown 13.0 x 9.5 m, crown base 3.5 m, 10 230 leaf cards,
 * 46 812 triangles, where the shipped row is 14.2 m / 9.0 x 13.5 m / 0.7 m / 7 700 /
 * 35 890:
 * - `children 4/5/10` + `start.1 0.72`: 4 leaders plus the one ez-tree always grows in
 *   `deciduous` = 5, out of the top quarter of a 21-unit trunk, and each leader carries
 *   5 branches that carry 10 twigs - 330 twigs, ref10's "outer 1-2 m of the crown is a
 *   dense twig cloud" (planner 22:10: "far too FEW branches - ours is ~15 bare sticks").
 *   Crown base 3.5 m on 12.9 m = 0.27 H, inside ref10/ref11's "clear trunk to the first
 *   big split at 0.25-0.30 H"; the shipped row is a pole that branches over its whole
 *   length and its leaves start 0.7 m off the ground.
 * - `angle.1 46` (was 54) with `radius.1 0.95`: the leaders leave the trunk at 44 deg
 *   above horizontal (ref10: "lower limbs near-horizontal, upper 30-50 deg from
 *   vertical" - ez-tree has one angle per level, so 46 is the middle of that) and are
 *   nearly as thick as the trunk above the split, which is what makes them read as
 *   leaders rather than branches.
 * - `radius.0 1.6` (was 1.41): 1.09 m dbh on 12.9 m = H/12, the ref11/ref12 range
 *   (H/12-H/10) - the shipped tree draws 1.0 m dbh on a 14.2 m tree. Root flare is L5.
 * - `start.2 0.68` (was 0.2): the twigs start near the LEADER TIPS, which is the
 *   "crown mass" lever: the leaf clumps become the outer shell of ref12, the inner
 *   crown shows limbs, and SILHOUETTE FILL - the share of the crown's own box that leaf
 *   triangles cover - goes from 34 % (shipped, "no crown mass") to 43 %.
 * - `leaves.count 30` per twig at `size 2.4` (0.25 m cards after the hero half-scale,
 *   against the shipped 0.47 m): 10 230 cards, so a clump is BUILT OUT OF leaves. With
 *   the first L6 row at `size 7.5` the planner wrote "leaf cards are now HUGE flat
 *   squares (read as cards at 15 m)" - the direction is many small, not few big.
 * - `length.3 9` (was 7): twigs 1.9 m, long enough that 30 cards along one read as a
 *   spray of leaves rather than a knot at the tip.
 * The two row overrides are levers `applyPreset` pins for every tree in the game, so a
 * lab row that wants different ones has to say so: `sections` ([9, 9, 3, 2] control
 * points per level: 9 on the trunk and leaders is the shipped row's TB1 fix, and 3 on
 * the branch level / 2 on the twig level is what bends them - with the pinned 2 and 1
 * every twig is a straight needle) and `gnarl` ([0.12, 0.34, 0.35, 0.3] against the
 * pinned [0.06, 0.16, 0.22, 0.24] - the sinuous zig-zag of ref10/ref11, not a straight
 * stick with one elbow).
 * NOT met by this row, honestly: the crown's widest leaf row sits at 0.70 H, against
 * ref12's ~0.45 H. The twig shell spreads at the tops of the leaders, and the only
 * levers that move it lower (`length.2`, `start.2` down) also move the mass back inside
 * the crown and drop fill; it wants a shape lever ez-tree does not expose (a per-level
 * child count that grows DOWN the leader), so it is a known gap, not a tuned value.
 * How to change safely: edit the JSON, re-measure with
 * `node --experimental-strip-types tools/oak_shape_probe.mjs` (0.3 s - it is for
 * narrowing, the shot is for deciding), then shoot `tools/oak_lab_shots.sh <tag>
 * --pair` and keep the L3 targets (`tools/oak_luma.py`: crown/ground 0.41-0.65, `full`
 * p10 <= 15 / p90 >= 125, `field` p10 <= 21 / p90 >= 95) - the shape moves those
 * numbers, which is why `OAK_LAB_V1` above was re-tuned with it. The game's row is
 * `HERO_OAK_SHAPE` in render/scatter/heroAssets.ts and does not read this file. */
export const OAK_LAB_SHAPE: HeroShapeRow = {
  name: 'oak_lab',
  raw: oakLabPresetRaw,
  /* Level 0 is 24, not L6's 9, for ONE reason: `heroAssets` sets `branch.sections[0]`
   * AND `branch.segments[0]` from this number, so 9 gave the trunk 9 radial verts per
   * ring - and a buttress flare needs >= 24 around to have 5 lobes at all (with 9 the
   * displaced ring read as a smooth taper, `l5c_full` vs `l6_full` nearly identical).
   * 24 sections also puts a ring every ~0.23 m up the trunk, which is what lets the
   * flare die out over 1.5 m instead of one long cone. Cost: ~1.1k more tris on the
   * lab's tree, and level 0's gnarl now has more steps (a hair crookeder trunk). */
  sections: [24, 9, 3, 2],
  gnarl: [0.12, 0.34, 0.35, 0.3]
};

/* ----------------------------- OAK1-L5: moss + root flare ---------------------------- */

/** What `render/veg/mossBake.ts` reads: the patchy MOSS CRUST mask, baked once. */
export interface OakMossBake {
  readonly size: number;
  readonly seed: number;
  /** The crust field: [cycles across, cycles down]. INTEGER, or the mask cannot wrap. */
  readonly patches: readonly [number, number];
  /** Where a patch starts, and how soft its edge is (both on the 0..1 noise field). */
  readonly threshold: number;
  readonly softness: number;
  /** The ragged bite inside a crust: [cycles across, cycles down, amount]. A crust without
   * it is a soap bubble; the refs show a colony with a gnawed edge and thin green inside. */
  readonly speckle: readonly [number, number, number];
}

/** What `render/veg/rootFlare.ts` reads: the buttress flare of the trunk base (ref11). */
export interface OakFlare {
  /** How far up the trunk the flare reaches, m. MUST stay below the first split of
   * `OAK_LAB_SHAPE`, or it widens limbs instead of roots. */
  readonly heightM: number;
  /** The radius multiplier at the very base, on the crest of a buttress. */
  readonly widen: number;
  /** How many buttresses around the trunk, and how narrow their crests are. */
  readonly lobes: number;
  readonly sharpness: number;
  /** SC2d: C1 (smootherstep) flare top instead of `(1-t)^sharpness`; unset = the accepted L9 profile. */
  readonly smoothTop?: boolean;
  /** Radius share between two buttresses (1 = no trough, i.e. a plain cone). */
  readonly trough: number;
  /** Which way the buttresses face, rad - a fixed value so the shot is repeatable. */
  readonly phaseRad: number;
  /** Vertices further than this from the tree axis are not trunk: skip them, m. */
  readonly maxRadiusM: number;
  /** Bark u over the flare, as metres of arc per tile (OAK1-L9b; 0 keeps the shipped uv). */
  readonly tileArcM: number;
}

/** The lab's moss. The mask is baked once at load and uploaded as a texture - the shader
 * fetches it, it never computes noise (F3: 5.5 ms for that in a fragment). */
export const OAK_LAB_MOSS_BAKE: OakMossBake = {
  size: 512,
  seed: 2211,
  patches: [7, 5],
  // 0.5/0.22, from 0.55/0.16: the planner's read of ref10 is a CRUST over the lower
  // trunk, not a few islands - the old row left the damp zone mostly bare bark.
  threshold: 0.5,
  softness: 0.22,
  speckle: [40, 26, 0.4]
};

/** How the mask becomes green on the tree. `upPower` is the sharpening of `normal.y`: ref3
 * and ref10 put moss on the TOP of a limb and leave its south face bare bark, which a bare
 * `normal.y` term smears over the whole upper half. `yStart`/`yEnd` are the trunk heights
 * between which the moss thins out - the base is greenest, high limbs get only their tops.
 * `color` is sRGB 0..1; the lab converts it to linear before the upload. */
export const OAK_LAB_MOSS: Readonly<{
  bake: OakMossBake; amount: number; upPower: number; yStart: number; yEnd: number;
  color: readonly [number, number, number];
}> = {
  bake: OAK_LAB_MOSS_BAKE,
  amount: 1,
  // 1.6, not 2.2: the first row needed an almost flat top face, and on a 12.9 m oak the
  // only near-flat bark is a few square centimetres of limb crest - the shots showed NO
  // moss anywhere. 1.6 greens a shoulder of the limb, which is what ref3 actually shows.
  // 1.15, from 1.6: at 1.6 `trunkUp` showed NO moss on the leaders at all - a limb needs
  // an almost flat top face to qualify, and a limb's crest is a few square centimetres.
  // 1.15 greens a shoulder, which is the width ref3 actually shows.
  upPower: 1.15,
  // The damp zone reaches ~2.2 m up the trunk (ref10/ref11: the green creeps a metre or
  // two up the base) and is gone by 6.5 m, well below the outer crown.
  yStart: 2.5,
  yEnd: 7.0,
  /* A PALE GREEN-GREY crust, not a dark green: ref10's lower trunk is a lichen-moss
   * wash LIGHTER than the bark, and both darker rows before this one (0.14/0.24/0.09,
   * then 0.22/0.34/0.14) came back as a dark stain that read as damp bark, not as moss -
   * the mix darkens the trunk instead of crusting it. The mix is in linear light, so this
   * sRGB triple lands at about (0.11, 0.16, 0.07) linear. */
  color: [0.46, 0.48, 0.42]
};

/** The lab's root flare: five buttresses, 1.8x at the base, over the lowest 0.85 m of a
 * 4.4 m trunk whose first split is well above that (`OAK_LAB_SHAPE` splits at ~1.5 m). */
export const OAK_LAB_FLARE: OakFlare = {
  // ref11: the base is ~2x the trunk, the lobes reach ~0.5 m out at the ground and run
  // up ~1 m. Measured from the GROUND LINE (the call site passes the plant's sink), not
  // from the geometry's y=0 - the lowest `sinkFrac * height` = 0.52 m of trunk is
  // underground, so a flare measured from y=0 buries its widest ring and shows only the
  // tail of the taper, which is exactly what `l5c` looked like.
  // SC2fix2 D: retuned for the SC trunk (0.48 m radius). widen 2.0 ended in a band; gentler, taller.
  heightM: 2.4,
  widen: 1.55,
  lobes: 5,
  sharpness: 1.6,
  trough: 0.45,
  phaseRad: 0.4,
  maxRadiusM: 1.6,
  // OAK1-L9d: the bark tile over the flare, in metres of ARC (render/veg/rootFlare.ts). 0.5 m
  // straightened the close furrows but banded `full`, so the lab state is 0 = the shipped uv.
  tileArcM: 0
};

import type { OakLeafTex } from '../render/veg/oakLeafTexture';

/* -------------------------------- OAK1-L7: near 3D leaves -------------------------------- */

/** What `render/veg/oakLeaf.ts` reads to build one leaf, and where it puts them. The
 * cross-fade band and the leaf colour are here too, because they are the same decision:
 * how far out a real leaf is worth its triangles. */
export interface OakLeaf3d {
  /** OAK3-N5: the outline FAMILY is data, not code. 'lobed' (oak) keeps the cosine sinuses,
   * 'ovate' is a plain blade, 'needle' is the narrow conifer blade. */
  outline?: 'lobed' | 'ovate' | 'needle' | undefined;
  /** OAK3-N5: needles are born in fascicles of this many per bud (Scots pine: 2). */
  fascicles?: number | undefined;
  /** E3: emit ONE geometric face per triangle instead of two mirrored ones. The tree shader
   * already flips the normal with gl_FrontFacing (tree.frag.glsl:186), so a DoubleSide
   * material shows the back correctly - the second copy was pure build time and heap.
   * The shipped game row leaves this undefined and keeps its byte-identical two-face mesh. */
  singleFace?: boolean | undefined;
  /** Rounded lobes per side (an English oak runs 5-7) and how ROUNDED: the lobe term is
   * `trough + (1-trough) * (0.5+0.5*cos(2*pi*lobes*t))^lobeRound`, so a higher round is a
   * blunter lobe and a lower one is a sharper sinus. */
  lobes: number;
  lobeRound: number;
  /** MID (8-30 m) and FAR (> 30 m) outline samples - same outline family, 4*n+4 triangles - plus
   * the LOD bands in METRES and the width of the dithered cross-fade between them (OAK1-L10a). */
  midSamples: number; farSamples: number;
  lodNear: number; lodMid: number; lodFade: number;
  /** OAK3-5c MACRO tier: only inside `lodMacro` metres (< 0.5 m), a smooth 24-32
   * sample outline with raised vein relief. Optional: absent rows keep 3 tiers. */
  macroSamples?: number | undefined;
  veinRelief?: number | undefined;
  lodMacro?: number | undefined;
  macroFade?: number | undefined;
  /** Outline samples PER SIDE of the NEAR tier (L10a: 18 -> 76 triangles; 32 was the L7 look, but
   * every card now carries three tiers and a vertex-shader LOD still pays the vertices of the tiers
   * it hides - docs/arch/OAK1_REPORT.md L10a). The silhouette is a polygon, so this is what makes the lobes
   * ROUND rather than sawtoothed: at 5 lobes it takes ~6 samples per lobe before the chord
   * between two samples stops reading as a point. */
  samples: number;
  /** Half-width share at the deepest sinus, between two lobes. */
  trough: number;
  /** OAK3-5d: the 8 m near tier cannot afford 16 samples/lobe, so it uses a shallower
   * sinus that still turns < 30 deg at 4 samples/lobe (the lobes stay round, not a saw). */
  nearTrough?: number | undefined;
  /** The obovate envelope `sin(pi * t^envelope)`: below 1 the widest point sits below the
   * middle of the blade and the tip closes to a short point, which is the oak silhouette. */
  envelope: number;
  /** Width / length of the blade. */
  widthRatio: number;
  /** A real leaf's LENGTH in metres. Absolute, NOT the card's size: the card is the FAR
   * representation and its quad is much bigger than a leaf (that is what filled the `leaf`
   * crop with one green slab at `l7`). refs 6/7 run 7-14 cm. */
  leafM: number;
  /** Unit length of the template (1.0): the leaf is then SCALED by the card's own height,
   * so a near leaf is exactly as big as the card it replaces at that twig. */
  length: number;
  /** Stalk length as a share of the blade, and the midrib crease (out-of-plane per unit x)
   * and the tip curl (out-of-plane at t = 1). */
  stalk: number;
  fold: number;
  curl: number;
  /** Size multiplier on `leafM`, and the per-leaf jitter of it. */
  size: number;
  sizeJitter: number;
  /** Heading jitter about the card normal, and roll about the leaf axis, in radians: this
   * is what stops a hundred leaves on a twig reading as one green plate. */
  heading: number;
  roll: number;
  /** Only cards this far out in the crown (aDepth: 0 = interior, 1 = shell) get a real
   * leaf - the shell is where the twigs and their leaf clusters live. */
  depthMin: number;
  /** Leaves per card. A card is a CLUSTER quad, not one leaf - at 40 cm (the `leaf` view)
   * one leaf where a cluster used to be reads as a hole, so each card grows a small spray
   * spread over its own quad (`spread`) with its own roll. */
  cluster: number;
  /** How much of the card's own extent the spray covers, as a share of its height. */
  spread: number;
  /** Hard cap on the leaves built: the vertex budget is the whole cost of this step. Cards
   * are sampled with an EVEN STRIDE, never a prefix, so the near leaves sit all over the
   * crown instead of on the first branch ez-tree wrote. */
  maxLeaves: number;
  /** The `aPart` the near leaves are stamped with: 1, the leaf shading path (AO, hue
   * jitter, translucency) exactly as the card had it. */
  part: number;
  /** The discriminator, stamped into `aRank`: the stochastic leaf rank is always in
   * [0,1] for a card, so a negative value means "real 3D leaf geometry" to the vertex
   * shader (no shrink, no edge-on collapse, keep your own normal). */
  rankFlag: number;
  /** The cross-fade band in metres (uLeaf3d.y/z): inside `fadeStart` only real leaves,
   * past `fadeEnd` only cards, between them a dithered dissolve of both. */
  fadeStart: number;
  fadeEnd: number;
  /** Back-lit transmission gain on the real leaves, carried in uLeaf3d.w (0 in the game,
   * which then keeps heroBack exactly as it was). The shader scales it by the leaf's
   * thinness - the crown-depth term heroCrownSun already shades with. */
  backGain: number;
  /** A real leaf has no sprite to fetch, so this is its albedo (sRGB 0..1). ref6/7: a mid
   * green with a grey cast, NOT the saturated green a sprite mean tends to give. */
  color: readonly [number, number, number];
}

export const OAK_LAB_LEAF: OakLeaf3d = {
  singleFace: true, // E3: double-sided material + gl_FrontFacing flip; half the build and heap
  lobes: 6, // 6 cosine periods -> 5 visible lobes inside the obovate envelope (brief: 5-7)
  // OAK3-5f: the saw was UNDERSAMPLING, not the shape. (0.5+0.5cos)^p with p<1 is
  // exactly a round crest + pinched sinus (an English oak); flattening trough/lobeRound
  // in 5d removed the lobes. Restore them and pay for enough samples: crest turn is
  // measured AT THE CREST only (a sinus is meant to be a sharp notch). Phase-aligned
  // n = lobes*k so a crest lands on a sample.
  // OAK4-D: near 96 (16/lobe) -> 48 (8/lobe). n = lobes*k still lands a sample exactly on
  // every crest, so 5 lobes stay round; crest turn rises 26 -> ~52 deg, which is only
  // legible inside ~1 m where the 144-sample MACRO tier (below) covers it. This halves
  // the tier-0 (near) leaf triangles - the whole point of the cheaper-near-oak step.
  // `?leafSamples=N` (sotmOakSystem) overrides for the 96-vs-48 cost/shot A/B.
  samples: 48,
  nearTrough: 0.62,
  // OAK3-5f2: the mid tier draws ~100k leaves at full/trunkUp; 48 samples cost 10M tris.
  // At a few px per leaf the 3 broad lobes are not legible, so 20 samples is enough there;
  // the 5 round lobes live in the 144-sample MACRO close-up (unchanged).
  // OAK3-N13b H3: 6 samples (~12 tris) beyond 9 m, down from 14 (~28 tris); far stays 3 (~6 tris).
  // USER 11-17: mid = ROUNDED leaf (8 samples of the lobeless envelope, ~16 tris) to ~140 m;
  // far stays the 4-tri blade (LOD 2/3 'seem fine').
  midSamples: 8, farSamples: 2,
  // OAK3-5f2: ~100k leaves at 96 tri/leaf is 10M tris. The near tier is only legible in the
  // macro close-up (< 2.5 m); trunkUp (3.2 m) and the whole-tree views take the cheaper mid
  // tier, so the close view keeps its 5 round lobes without paying for them on every leaf.
  lodNear: 2.5, lodMid: 30.0, lodFade: 1.2,
  // OAK3-5c: a 28-sample macro tier was MEASURED at 18.3M tris / 16.3 ms in `leaf`
  // (oak35c_probe): 55,910 leaves x 118 macro tris, plus the near tier in the band.
  // 14 samples is the largest that holds the 6M-tri / 60fps budget with this crown:
  // 62 tris/leaf -> 3.5M macro, 5.9M with the cross-faded near tier. Still twice
  // the outline resolution of the 8 m near tier; 2 cm vein ridges come from the
  // same procedural layout the albedo bake uses (OAK_LAB_LEAF_TEX).
  // OAK3-5f: veinRelief 0 - the per-vertex relief term stair-stepped at the outline
  // and drew the pale zigzag; the baked albedo (OAK_LAB_LEAF_TEX) carries the veins.
  macroSamples: 144, veinRelief: 0, lodMacro: 0.5, macroFade: 0.1,
  // OAK3-5f: restore the shallow power (< 1) and deep sinus - ref6/ref7's sinuses
  // reach 1/3-1/2 toward the midrib. The crest stays round because it is sampled
  // 16-24 times per lobe; only the sinus is a notch, which the gate ignores.
  lobeRound: 0.42,
  trough: 0.62,
  envelope: 0.8,
  widthRatio: 0.66,
  leafM: 0.15,
  length: 1.0,
  stalk: 0.16,
  fold: 0.35,
  curl: 0.1,
  size: 1.05,
  sizeJitter: 0.3,
  heading: 1.3,
  roll: 1.1,
  cluster: 1,
  spread: 0.45,
  depthMin: 0,
  maxLeaves: 20000,
  part: 1,
  rankFlag: -1,
  fadeStart: 6.0,
  fadeEnd: 8.0,
  // OAK3-5d: the old [0.5,0.6,0.26] + backGain 3.0 made 25 % of crown pixels read
  // yellow (R/G 0.885 vs grass 0.831). backGain times uHeroTint=[0.85,1,0.35] and
  // the ±0.04-turn hue jitter were the cause; a summer oak is a darker, greener leaf.
  color: [0.40, 0.56, 0.22],
  /** Back-lit transmission gain on the real leaves, carried in uLeaf3d.w (0 = the game,
   * which keeps heroBack exactly as it was). Scaled in the shader by the leaf's thinness. */
  backGain: 3.0 // OAK3-N10c: backlit leaves transmit light (refs: pale olive from below)
};

/** The near leaf's baked albedo detail (render/veg/oakLeafTexture.ts): midrib, side veins,
 * pale margin, slow mottling. Baked once at load - the shader only fetches. */
export const OAK_LAB_LEAF_TEX: OakLeafTex = {
  // OAK3-5f: 128 px made a 0.014-uv vein ~1.8 texels wide - magnified in `leaf`,
  // each texel step printed a ~15 px stair (the pale zigzag). 512 px is ~7 texels.
  size: 512,
  veins: 5,
  margin: 0.035,
  // OAK3-5f: no baked midrib/side-vein lines - a straight uv line maps to a zigzag
  // through a lobed outline (its half-width oscillates 0.38-1.0). The crease is now
  // geometry (smooth fold in oakLeaf.ts); the margin still catches the sky.
  midrib: 0,
  veinGain: 0,
  blotch: 0.16
};

/* ---------------------- OAK3-N13: inner canopy volume ---------------------- */
/** A cheap dark shell behind the real leaves so the clump CORES are opaque (LAI without
 *  drawing 5x the leaves). Radius is a fraction of each clump's measured leaf spread; several
 *  small lobes per clump keep the underside lumpy rather than a smooth ball. */
export interface OakCanopyVolumeRow {
  readonly shellCount: number;  // dark shells sampled from interior leaves
  readonly shellM: number;      // radius of one shell, metres
  readonly albedoGain: number;  // of the leaf albedo, in deep shade
  readonly detail: number;      // icosahedron subdivision
}
export const OAK_CANOPY_VOLUME: OakCanopyVolumeRow = {
  // Small dark shells at interior leaf positions: they can only close holes INSIDE the crown,
  // never stick out as green balls (the clump-centre version did). 1200 * 80 tris = 96k.
  shellCount: 1200, shellM: 0.28, albedoGain: 0.07, detail: 1
};

/* --------------------------- OAK1-L9b: the bark uv wrap --------------------------- */
/** The lab's scanned bark was cut for the trunk the grower used to build (median radius
 * 0.544 m); L5's flare put the ground-line radius at 1.086 m, so the same uv wrap now draws
 * every furrow twice as wide around the base and the bark reads as horizontal fish-scale at
 * 1.3 m. `axis` is which uv component runs AROUND the trunk (the other runs up it) and
 * `factor` how many times as often it wraps; both are picked from the `bark` shot, because the
 * wrong axis makes the furrows short instead of thin. 1 / no change leaves the tree as drawn. */
export const OAK_LAB_BARK_UV: Readonly<{ axis: 'x' | 'y'; factor: number; swap: boolean }> = {
  axis: 'x',
  factor: 1.0,
  swap: false
};
