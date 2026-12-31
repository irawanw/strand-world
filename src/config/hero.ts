/* hero.ts (TB1) - the hero plants as DATA: one hero tree + a hand-ful of hero
 * bushes, placed in the open meadow the walk starts in (`?hero=1`, planner TB1
 * brief 00:30, "1 tree model and 1 bush model at least"). The composition is a
 * slot here, not code: heroSystem.ts reads this and plants it. Default OFF -
 * the URL is the switch until the user says ship.
 *
 * Invariants:
 * - hero OFF changes nothing: no assets load, no program compiles, no caster
 *   registers (the golden set runs with hero off and cannot move).
 * - the shapes come from ez-tree's OWN tuned presets (oak_medium, bush_3 -
 *   MIT dep, already vendored); the scales below are the only art knobs that
 *   touch the SHAPE, and they are here because the presets are authored in
 *   ~40-70 m giants (the bush spike "grew a 42 m oak instead of a shrub").
 * How to change safely: positions are world XZ metres on the meadow near the
 * start cam (pose c1 stands at -1813.7,-4050.2, the u2 sward cam at
 * -1822.7,-4012.0); move a prop a few metres, never off the meadow - the
 * system plants at the drawn ground and nothing else. */

/** One planted hero prop: world XZ, uniform scale, yaw (rad). */
export interface HeroProp {
  x: number;
  z: number;
  scale: number;
  yaw: number;
}

export const HERO_V1 = {
  /** The hero oak: ~14 m after `treeShape`. Draft 1 (-1815,-4001) sat ON the
   * beach strip; draft 2 (-1852,-4028) looked like meadow from the scout but
   * heightAt says it is a hillside (24.6, and 28.9 at x=-1862 - the ground
   * rises ~1 m per 6 m west). This slot stands on the shoulder above the u2
   * sward cam (heightAt 15.6 vs the cam's 13.0), and the cameras sit on the
   * SAME slope a few metres uphill looking north-east INTO the 8.40 h sun,
   * with the coast behind - back-lit hero against sky and sea. All nine points
   * (slot + cams) heightAt-verified on the 3060; see docs/arch/P2_REPORT.md. */
  tree: { x: -1828.0, z: -4014.0, scale: 1, yaw: 0.7 } as HeroProp,
  /** Four hero bushes on the shoulder around the oak (13.3..19.2 m). */
  bushes: [
    { x: -1834.0, z: -4011.0, scale: 1.1, yaw: 2.2 },
    { x: -1822.0, z: -4018.0, scale: 0.85, yaw: 4.1 },
    { x: -1830.0, z: -4020.0, scale: 1.25, yaw: 0.4 },
    { x: -1838.0, z: -4016.0, scale: 0.95, yaw: 5.4 }
  ] as readonly HeroProp[],

  /** oak_medium is a 67.9 m giant (lengths summed); `lengthScale` brings it to
   * a real oak's 14 m. `radiusScale` scales ONLY the trunk (heroAssets
   * presetFromJson: ez-tree multiplies child radii by the parent's radius, so
   * a uniform rs shrinks tips by rs^depth - the 01:58 "wires"); 0.34 gives a
   * ~0.48 m trunk and keeps the preset's own branch-to-trunk proportions. */
  treeShape: { lengthScale: 0.21, radiusScale: 0.34 } as { lengthScale: number; radiusScale: number },
  /** bush_3 (the bushiest ez-tree preset, 13 stems from the ground) sums to
   * 32.8 m; 0.045 -> a ~1.4 m shrub with 3 cm stems, 0.07 a 4 cm trunk. */
  bushShape: { lengthScale: 0.045, radiusScale: 0.07 } as { lengthScale: number; radiusScale: number },

  /** The PBR bark set (ez-tree's own oak JPEGs) as the shader reads it. */
  bark: {
    /** Bark uv tile: branch uv is (around, along); 1.6 repeats the 1 k map
     * along a 14 m trunk ~3x - the scale oak_medium itself ships (y: 10 on a
     * 68 m trunk = the same repeats per metre). */
    tile: 1.6,
    /** Normal detail gain (1 = the map as shipped). */
    normalGain: 1.15,
    /* TE2 (planner 13:26 fix b, user: "the trunk and branch too need more shading
     * process or adjustment"). The grove's OWN bark values, so `?hero=1` and the v1
     * rows cannot move: `gainEz` dims the bark map (the ez oak trunk reads pale
     * grey-pink against the lit meadow in the oak_large sheet) and `normalGainEz`
     * deepens the crevice relief the map already carries. */
    gainEz: 0.7,
    normalGainEz: 1.4
  },

  /** The leaf terms: per-leaf hue jitter +-4 % of a full turn (the brief's
   * "no two leaves the same green"), thickness into the back-light lobe, and
   * the yellow-green transmit tint (chlorophyll passes green, eats blue -
   * the same curve as grass.light.transmitTint). */
  leaf: {
    hueJitter: 0.04,
    /** Into the rim lobe (heroBack pow8/0.3, TB1 review 02:36): 0.7 keeps the
     * crown's mid-green hue band the streamed trees beside it sit in. */
    thickness: 0.7,
    /** TE1 (planner 12:08: "the HERO back-light ... leaves pale yellow-white and
     * brighter than the lit meadow"). The ez-tree grove arms HERO; the v1 grove
     * arms none, so this lobe is the WHOLE leaf-brightness gap between them, and
     * it is linear in this number (heroBack: pow(dot(view,-key),8) * 0.3 * uHero.z).
     * Measured at the user cams, same cam/seed/hour, leaf-hue pixels only
     * (tools/te1_leaf_luma.py): ez/v1 mean luma 150 % (u1fly) and 144 % (u2dash),
     * and at u1fly the crown was BRIGHTER than the sunlit meadow (1.21x vs v1's
     * 0.80x). The brief's target is within +-10 % of v1, so the grove runs the
     * lobe at 0.12 = 17 % of the hero value: a rim hint against the sun stays, the
     * wash does not. The hero tree (heroSystem) keeps 0.7 - it was reviewed there. */
    thicknessEz: 0.0,
    /* TE2 (planner 13:26 fix a, user-approved past values): the grove's leaf ALBEDO
     * gain, into `uHeroGain.y`. Per pixel the two arms shade identically and the leaf
     * sprites are byte-identical files, so the gap is the preset crowns' leaf-quad
     * DENSITY - a dense crown fills its silhouette with the sprite's own bright sage
     * where the sparse invented crown shows twig, occluded interior and sky. Measured
     * at the user cam (tools/te1_leaf_luma.py): the ez crown sat at 140 % of the v1
     * crown's mean luma. A LINEAR albedo gain g moves the sRGB code mean by about
     * g^(1/2.2), so 0.55 lands the crown near v1 (140 % x 0.76 = 106 %). The hero
     * plant and the v1 rows keep a gain of 1. */
    gainEz: 0.55,
    /* TE2 (planner 13:45): saturation around the leaf's own luma, put back AFTER the
     * gain (1 = off). The gain plus the crown AO pulled the crown toward grey - measured
     * at the user cam the crown's mean sat fell to 79.6 % of the v1 crown while its luma
     * landed at 107 %. 1.15 buys the colour back; the hero plant writes 1. */
    satEz: 1.15,
    /** The grove's OWN crown AO pair (interior, shell) - TE1, planner 12:08 fix 2.
     * The shipped pair is (0.6, 1.0) and it was tuned on OUR invented crowns, which
     * are sparse: a lot of bare twig and interior sky shows through them, and the
     * twig mass is what darkens them. An ez-tree crown is a DENSE ball of leaf
     * quads (Bush 1 alone is 2.5k leaf cards; the shipped tree presets more), so
     * the same pair leaves the interior unoccluded and the whole crown reads
     * brighter than the sunlit meadow next to it - measured at the user cam
     * -1811,-4401 (same cam, seed, hour; leaf-hue pixels only,
     * tools/te1_leaf_luma.py): ez leaf mean luma 101.3 vs v1 65.3 = 155 %, and
     * 1.70x the grass vs v1's 1.09x. Deeper self-shadow is the term that pays for
     * density, so the grove runs a deeper pair. Re-measured with the back-light
     * lobe at 0 (planner 12:50 round 2) the grove still read 145 % of the v1 leaf
     * luma, so what is left is the DENSITY of the preset crowns - see
     * `EZ_LOD_DETAIL.near` - and this pair is the value that still reaches the mean.
     * The v1 grove keeps (0.6, 1.0) - it is the crown the pair was tuned on. */
    crownAoEz: [0.22, 0.36] as readonly [number, number],
    tint: [0.85, 1.0, 0.35] as readonly [number, number, number]
  }
};
