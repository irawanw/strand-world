/* ptOak.ts - the live PT oak's leaf recipe (user 12-18).
 * Purpose: "leaf for oak tree is too big make it smaller 2x and add more 2x (since we
 * reduce size to keep the crown density)". TreeGen English Oak preset: leafSize 0.182 m,
 * density 1.33, leafSpacing 1 (leaves per spray ~ density / leafSpacing; rules() clamps
 * density to 1.8 and leafSpacing to 0.55..1.8).
 * leafScale x preset leafSize; leafSpacing 0.665 + density 1.8 = 2.04x the L0 leaves
 * (measured 38304 -> 77997 on seed 5). leafScale 0.71 keeps the crown's leaf area
 * (2 x 0.71^2 = 1.0); 0.5 is the literal half size (crown area 0.5x).
 * l1Keep/l2Keep thin the mid levels back to their old card counts (the survivors are
 * sqrt-grown, so L1/L2 keep L0's leaf area - same crown, same cost as before).
 * URL (diagnostic): ?ptLeafS=<scale> ?ptLeafOld=1 (preset leaves, old keeps). */
export const PT_OAK_LEAF = {
  presetLeafSize: 0.182,
  leafScale: 0.71,
  leafSpacing: 0.665,
  density: 1.8,
  /** 0.7 (12-18 re-measured): 0.35 made L1 cards ~1.7x the small L0 leaf - another tree at
   *  the 15 m swap; 0.7 matches L0 in the lab at no fps cost (3060 start/c1/user 37.5/37.4/46.4
   *  vs 37.7/37.4/46.0). */
  l1Keep: 0.7,
  l2Keep: 0.5,
  /** the pre-12-18 L1 keep (preset leaves) */
  oldL1Keep: 0.7
} as const;
