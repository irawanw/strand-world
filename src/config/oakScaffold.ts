/* oakScaffold.ts - the Weber-Penn scaffold row for the SC oak (OAK2-SC2g).

   Every number here was read off ref10 (the 1946 px oak photo the planner measured) or taken from
   Weber & Penn 1995's parameter names. The growth code is veg/scaffold.ts; the dome the limbs stop at
   and the trunk height are still the SC row's (oakSC.ts), so a size preset changes one row and the
   scaffold follows it (SC-P: everything is a function of heightM).

   How to change safely: limb LENGTH is bounded by the crown envelope, so widening the crown (widthRatio)
   lengthens the limbs by itself - do not also raise lenFrac. `kinkDeg` is the oak's real elbow growth:
   scShape's straightening and Laplacian deliberately skip scaffold chains, so nothing smooths it.
*/
export interface OakScaffold {
  /** SC2h item 1: how many limbs the leader DIVIDES into at its top (an oak's trunk does not stop). */
  readonly upperLimbs: number;
  /** The upper limbs' angle from vertical, degrees: they rise, but not as a continuation of the pole. */
  readonly upperAngleLowDeg: number;
  readonly upperAngleHighDeg: number;
  /** Upper-limb length as a fraction of the trunk height that is left above its host node. */
  readonly upperLenFrac: number;
  /** SC2h item 1 (blunt ends): an authored chain may not END - its last node forks by this much. */
  /** SC2i item 4: the stem's radius STEPS DOWN by this factor above every limb that leaves it
   * (ref10's trunk narrows where a limb leaves it; the pipe model alone gives a smooth cone). */
  readonly stepDownFrac: number;
  /** SC2j item 4: the hardest a colonizer branch may be where it leaves a scaffold limb. */
  readonly scChildFrac: number;
  /** SC2k item 1: the authored floor fades to the pipe value over the last this fraction of the
   * tree's height on a scaffold chain (0.08 x 12.6 m = 1 m), so a limb ends on its children
   * (Da Vinci) instead of a saw-cut disc. A fraction, not metres: the row scales with the tree. */
  readonly endFadeFrac: number;

  readonly tipForkDeg: number;
  readonly tipForkLenM: number;
  /** SC2h item 2: an upper limb carries at least this fraction of the TRUNK BASE radius, whatever the
   * pipe model says - the leader divides, it does not thin into a twig. */
  readonly upperFloorFrac: number;

  /** Central leader: the trunk keeps growing to this fraction of H, thinning, inside the crown. */
  readonly trunkFrac: number;
  /** Weber-Penn `curve`: the amplitude of the trunk's gentle S, degrees. */
  readonly trunkCurveDeg: number;
  /** Weber-Penn `curveV`: random wobble on the trunk, degrees per segment. */
  readonly trunkWobbleDeg: number;
  /** How far the trunk thins over its own run, fraction of the base radius (ref10: it stays thick). */
  readonly trunkTaper: number;
  /** Whole-trunk lean from vertical, degrees (ref10: a few degrees, never a pillar). */
  readonly trunkLeanDeg: number;
  /** Node spacing along a scaffold chain, metres. */
  readonly stepM: number;
  /** `branches`: how many laterals leave the trunk. ref10: 6-9. */
  readonly laterals: number;
  /** `baseSize`: the lowest lateral's height, as a fraction of H. */
  readonly baseFrac: number;
  /** The highest lateral's height, as a fraction of H. */
  readonly topFrac: number;
  /** `rotate`: the azimuth gap between successive laterals, degrees (alternate, not whorls). */
  readonly rotateDeg: number;
  readonly rotateVarDeg: number;
  /** `downAngle` from vertical for the LOWEST lateral (ref10: 70-85 deg, near horizontal). */
  readonly downLowDeg: number;
  /** ... and for the highest (ref10: 35-50 deg). */
  readonly downHighDeg: number;
  readonly downVarDeg: number;
  /** `curveRes`: segments per limb; the kink alternates every segment, so this is the elbow count. */
  readonly segs: number;
  /** The elbow: degrees of the alternating kink (ref10: 15-35 deg, gate has no elbow over 45). */
  readonly kinkDeg: number;
  /** `curveV` on a limb: degrees of wobble per segment on top of the kink. */
  readonly wobbleDeg: number;
  /** The limb's own arch, degrees over the whole run, on the LOW limbs (ref10: near-horizontal limbs
   * whose tips hang). It is what makes chord/arc < 0.95: an alternating kink alone cancels itself. */
  readonly tipDroopDeg: number;
  /** Limb length as a fraction of H for the lowest limb (Weber-Penn shape ratio). */
  readonly lenFrac: number;
  /** How much shorter the topmost limb is, fraction of lenFrac. */
  readonly lenTaper: number;
  /** A lateral's radius at its junction, x the trunk radius there (ref10: 0.4-0.5). */
  readonly radiusFrac: number;
  /** A sub-limb's radius at its junction, x the limb radius there. */
  readonly subRadiusFrac: number;
  /** Radius at mid-length, x the junction radius (ref10: <= 0.6). */
  readonly taperMid: number;
  /** `subBranches`: how many side branches a lateral carries, and from what fraction of its length. */
  readonly subLow: number;
  readonly subHigh: number;
  readonly subFromFrac: number;
  /** Side-branch angle from vertical, degrees (ref10: up and out, 45-60). */
  readonly subAngleLowDeg: number;
  readonly subAngleHighDeg: number;
  /** Sub-limb length as a fraction of its parent limb. */
  readonly subLenFrac: number;
}

export const OAK_SCAFFOLD_V1: OakScaffold = {
  trunkFrac: 0.63,
  trunkCurveDeg: 7,
  trunkWobbleDeg: 6,
  trunkTaper: 0.7,
  trunkLeanDeg: 4,
  stepM: 0.22,
  laterals: 7,
  baseFrac: 0.22,
  topFrac: 0.6,
  rotateDeg: 140,
  rotateVarDeg: 15,
  downLowDeg: 80,
  downHighDeg: 42,
  downVarDeg: 8,
  segs: 10,
  kinkDeg: 30,
  wobbleDeg: 4,
  tipDroopDeg: 75,
  lenFrac: 0.46,
  lenTaper: 0.55,
  radiusFrac: 0.48,
  subRadiusFrac: 0.4,
  taperMid: 0.42,
  subLow: 3,
  subHigh: 6,
  subFromFrac: 0.1,
  subAngleLowDeg: 45,
  subAngleHighDeg: 60,
  subLenFrac: 0.45,
  upperLimbs: 3,
  upperAngleLowDeg: 18,
  upperAngleHighDeg: 34,
  upperLenFrac: 1.35,
  stepDownFrac: 0.88,
  scChildFrac: 0.5,
  endFadeFrac: 0.08,
  tipForkDeg: 18,
  tipForkLenM: 0.9,
  upperFloorFrac: 0.2
};
