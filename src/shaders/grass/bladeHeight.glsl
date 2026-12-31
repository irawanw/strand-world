/* grass/bladeHeight.glsl - stage 4: what kind of plant this fan blade is, and
 * how tall it is.
 *
 * A slot is one TUFT: fans 0/1/2 are three unequal blades 120 deg apart, and on
 * the near tier fan 3 is a LEAF growing out of fan 0's stem. A uSeedStemShare of
 * tufts make fan 0 a narrow, tall seed stem.
 * Stages, in call order:
 *   bladeFormFlags   -> fanSel, isLeaf, isSeed, fh
 *   bladeBaseHeight  -> height from the hash, drift field, population, thinning
 *   bladeFades       -> shortKind, linT; edge shrink and fan-2 fade (no pops)
 *   bladeStem        -> stemH; clump field, dryness and tall-stem scale
 *   bladeFinalHeight -> leaf/seed/fan scale, ceiling, moss stub, flower tuck
 * Every distance fade here SHRINKS blades continuously: a range change never
 * switches a blade on or off at full height.
 * How to change safely: the stem height a leaf is rooted on must get every
 *   scale the visible stem gets, or the leaf floats above its stem. */

void bladeFormFlags(inout Blade bl) {
  bl.fanSel = vec3(step(aFan, 0.5), step(0.5, aFan) * step(aFan, 1.5), step(1.5, aFan));
  // uKind gates both: for moss `aFan` is a ring-corner index, not a fan
  bl.isLeaf = step(2.5, aFan) * (1.0 - uKind);
  float seed = step(1.0 - uSeedStemShare, grassHash(iIdx, aBlade, 6.31).x) * (1.0 - uKind);
  bl.isSeed = seed * step(aFan, 0.5);
  // per-fan-blade variety: x = yaw jitter, y = height jitter, z = splay, w = hue
  bl.fh = grassHash(iIdx, aBlade * 3.0 + aFan, 4.0);
#ifdef G_TUFT
  // tuft fans: K stem blades and the LEAF at fan K. The fan-hash stride and the
  // leaf test follow K; fanSel CYCLES the three-step height ladder over the K
  // stems (a 12-blade tuft still has tall/mid/short variety), the leaf keeps
  // the third step exactly as today.
  bl.isLeaf = step(uTuftFans + 0.5, aFan) * (1.0 - uKind);
  float fanI = mod(aFan, 3.0);
  bl.fanSel = mix(
    vec3(step(fanI, 0.5), step(0.5, fanI) * step(fanI, 1.5), step(1.5, fanI)),
    vec3(0.0, 0.0, 1.0),
    bl.isLeaf
  );
  bl.fh = grassHash(iIdx, aBlade * uTuftFans + aFan, 4.0);
#endif
}

/** Height from the slot hash, the drift field and the population (tussock
 * per-clump height, or the short carpet), then the thinning terms. */
void bladeBaseHeight(inout Blade bl) {
  // CP2.1 R2: the draw is kept (bl.lenFrac) so the arch length-bias reuses it - a
  // second pow per vertex measured 0.2 ms of the 0.8 ms CP2.1 first costed.
  /* CP2.2c R2: the length spread is a NEAR look - it is judged in the c1 3x crop
   * and the worm crop, never past ~12 m - and past the fan-3 window it costs real
   * money (CP2.2 measured +3.13 ms at c1: the far population grows and shades more
   * pixels, and the far field is most of the frame). So the exponent fades back to
   * the KIND's own over uFan3Fade and every blade past it is exactly live's.
   * Unarmed both uniforms carry the kind's exponent, so the mix returns it
   * unchanged and this is the live math; the near lattice has no fan-3 window (the
   * 1e6 sentinel from formFadeRanges), so its blades keep the spread at full. */
  float lenExp = mix(uHeightExp, uHeightExpFar, smoothstep(uFan3Fade.x, uFan3Fade.y, bl.d));
  bl.lenFrac = pow(bl.h.z, lenExp);
  bl.height = mix(uHeightRange.x, uHeightRange.y, bl.lenFrac);
  bl.height *= mix(uFieldHeight.x, uFieldHeight.y, grassClump(bl.xz / uFieldScaleM + 13.7));
  bl.height *= 1.0 + (grassRotNoise(bl.xz, uPatchVar.x, 73.9) - 0.5) * uPatchVar.z; // plant groups
  /* Wet ground grows the sward tall, dry ground short (docs/G13_HABITAT.md 4
   * H3): the SAME baked moisture channel the ground and the moss cull read,
   * sampled at the blade root. uMoistHeight (1,1) - the shipped tuning - makes
   * this exactly 1, and it is 1 for every composition that says nothing. */
  bl.height *= mix(uMoistHeight.x, uMoistHeight.y, texture(uField, bl.xz * uFieldInv + 0.5).r);
  bl.height *= mix(mix(uCarpetHeight.x, uCarpetHeight.y, bl.g.w),
                   mix(uClumpHeight.x, uClumpHeight.y, hash12(bl.cell + 5.71)), bl.isTussock);
  // a thin field grows fewer, bigger plants (capped at uWidthBoostMax)
  float inv = min(inversesqrt(max(bl.share, 0.01)), uWidthBoostMax);
  bl.height *= mix(1.0, inv, uSparseHeightGain);
  // grow-in: the next slot to drop shrinks out over the last 12 % of the share
  bl.height *= smoothstep(0.0, 0.12 * bl.share, bl.share - bl.rank);
  bl.height *= bl.nearFanGrow;
}

/** Range fades. Short-range kinds (farM <= 20 m) end by shrinking each blade at
 * its own threshold eT instead of a screen-door dither (a dither at 3-8 m is a
 * crawling speckled ring). linT straightens the curved tier-0 shape into the
 * far tier's flat quad over uFormLin, and fan 2 shrinks out over uFan2Fade, so
 * both tier swaps happen on blades that already look like the next tier
 * (CPU twin: grassLayout.formFadeRanges - it computes the windows per kind,
 * moss included; the walk margin puts every blade past the window's end
 * before its patch can switch tier, which is what makes the swap invisible). */
void bladeFades(inout Blade bl) {
  bl.shortKind = step(uFarM, 20.0) * (1.0 - uKind);
  float edgeT = clamp((uFarM - bl.d) / max(uFadeM, 1e-3), 0.0, 1.0);
  float eT = grassHash(iIdx, aBlade, 7.77).x;
  bl.height *= mix(1.0, smoothstep(eT * 0.8, eT * 0.8 + 0.2, edgeT), bl.shortKind);
  bl.linT = smoothstep(uFormLin.x, uFormLin.y, bl.d);
  bl.height *= mix(1.0, 1.0 - smoothstep(uFan2Fade.x, uFan2Fade.y, bl.d),
                   step(1.5, aFan) * step(aFan, 2.5));
  // moss fan 3 (the dome's 4th corner, gone at the tier-1 swap) shrinks out
  // over uFan3Fade; the grass fan 3 is the LEAF and already fades down its
  // stem (bladeStem shootFade), so this line is moss-only.
  bl.height *= 1.0 - uKind * step(2.5, aFan) * smoothstep(uFan3Fade.x, uFan3Fade.y, bl.d);
#ifdef G_TUFT
  // tuft fans: past tier 0/1 the flat tier draws only 3 fans, so stem fans
  // 3..K-1 must already be gone at the tier swap. Each shrinks to height 0 in
  // its own window inside uFormLin (which ENDS at the first flat tier),
  // staggered by fan index + a per-slot hash so the tuft loses blades one at
  // a time - a fade, never a pop. The near kind has no lin window (off), so
  // its K fans live to the window edge, which is the point of the mode.
  float kStag = clamp((aFan - 3.0) / max(uTuftFans - 4.0, 1.0), 0.0, 1.0);
  float kEnd = mix(uFormLin.x, uFormLin.y,
                   kStag * 0.85 + 0.15 * grassHash(iIdx, aBlade, 8.31).z);
  bl.height *= 1.0 - step(2.5, aFan) * (1.0 - bl.isLeaf) * (1.0 - uKind) *
               smoothstep(kEnd - 1.5, kEnd, bl.d);
#endif
}

/** Fan 0's stem height and the plant-scale multipliers it shares with the
 * blade: a 2-scale clump field (taller drifts, scuffed spots), drier ground
 * grows shorter, and a uTallStemShare of stems poke through the mat. The leaf
 * fades out over 0.6..1 x r0 by sliding back down its stem. */
void bladeStem(inout Blade bl) {
  bl.stemH = bl.height * uTuftHeights.x;
  float shootFade = 1.0 - bl.isLeaf * smoothstep(0.6 * bladeR0M(), bladeR0M(), bl.d);
  bl.stemH *= shootFade;
#ifndef MOSS
  float clump = grassClump(bl.xz * 0.4) * 0.65 + grassClump(bl.xz * 1.25 + 17.0) * 0.35;
  float stemScale =
    mix(uClumpRange.x, uClumpRange.y, clump) *
    mix(1.0, 0.7, smoothstep(uDryRamp.x, uDryRamp.y, bl.macro.y)) *
    (1.0 + step(1.0 - uTallStemShare, bl.g.w) * (uTallStemGain - 1.0));
  bl.height *= stemScale;
  bl.stemH *= stemScale;
  bl.height *= shootFade;
  bl.height *= 0.7 + 0.6 * bl.fh.y;
#endif
}

/** Flower short-sward window: under a rosette the turf draws at uForbTuck x the
 * height (tucked, not mown - lower values cut a visible bare ring). The mask
 * fades out over the outer half of its window so a window shift never pops. */
float bladeForbTuck(Blade bl) {
  vec2 fuv = (bl.xz - uForbMaskWin.xy) / uForbMaskWin.z;
  float inWin = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(fuv.x - 0.5), abs(fuv.y - 0.5)));
  float forbM = texture(uForbMask, clamp(fuv, 0.0, 1.0)).r * inWin * edge * (1.0 - uKind);
  return mix(1.0, uForbTuck, forbM);
}

/** The rock's skirt: grass stands TALLER in the ring at a stone, which is where
 * a boulder holds snow, litter and morning water (docs/G13_HABITAT.md 4 H4). The
 * weight comes from the same 0.5 m window the flower bake's ring is drawn from, so
 * the thick flowers, the taller grass and the darker soil are one shape.
 * `uSkirtRaise` is the EXTRA fraction at full weight and 0 = off, so with no
 * composition - the shipped world - this multiplies by exactly 1.0. */
float bladeSkirtRaise(Blade bl) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(suv.x - 0.5), abs(suv.y - 0.5)));
  vec4 m = texture(uSkirtMask, clamp(suv, 0.0, 1.0)) * inWin * edge * (1.0 - uKind);
  /* R2 (planner 00:16): the sward stands taller in the wide shelter ring (R) and
   * DIPS right against the stone (G), so the blades lie down along its foot
   * instead of standing through the base of the model - that dip is what closes
   * the seam between the rock and the ground. */
  return 1.0 + uSkirtRaise * m.r - uSkirtTuck * m.g;
}

/** R2e (planner 02:56): the stone's occlusion, applied to the BLADE rather than
 * to the ground - the refs show grass growing to the stone, shorter and DARKER in
 * its shadow, with only a thin line of soil at the contact. Same G weight the
 * lean and the tuck read, so the dip, the lean and the shade are one shape;
 * `uSkirtShade` is 0 with no composition, which leaves the colour untouched. */
float bladeSkirtShade(Blade bl) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(suv.x - 0.5), abs(suv.y - 0.5)));
  float g = texture(uSkirtMask, clamp(suv, 0.0, 1.0)).g * inWin * edge * (1.0 - uKind);
  return uSkirtShade * g;
}

/** A SOFT ceiling: below 60 % of uHeightCeil a height is untouched; above, it is
 * compressed by 1 - exp(-x) toward the ceiling, so it never passes it but every blade
 * keeps its own height. The hard min() cut every tall tuft to the SAME 0.75 m and the
 * sward read as a trimmed hedge (user 12-28: "grass height is being trimmed"). */
float bladeSoftCeil(float h) {
  float knee = 0.6 * uHeightCeil;
  float room = max(uHeightCeil - knee, 1e-3);
  return min(h, knee) + room * (1.0 - exp(-max(h - knee, 0.0) / room));
}

/** Leaf length (a range per leaf), seed stem height, per-fan scale, then the
 * ceiling (the clump x tall-stem x seed gains multiply, so the product needs a
 * cap), the moss stub (0.3 x, a cm shoot) and the flower tuck. */
void bladeFinalHeight(inout Blade bl) {
  bl.height *= mix(1.0, mix(uLeafLength.x, uLeafLength.y, bl.fh.z), bl.isLeaf) *
               mix(1.0, uSeedStemHeight, bl.isSeed);
  bl.height *= dot(uTuftHeights, bl.fanSel);
  bl.height = bladeSoftCeil(bl.height);
  bl.stemH = bladeSoftCeil(bl.stemH);
#ifndef MOSS
  bl.height *= mix(1.0, 0.3, bl.stubW);
  bl.stemH *= mix(1.0, 0.3, bl.stubW);
  float tuck = bladeForbTuck(bl);
  bl.height *= tuck;
  bl.stemH *= tuck;
  float raise = bladeSkirtRaise(bl);
  bl.height *= raise;
  bl.stemH *= raise;
#endif
#ifdef REAL_GRASS_SHAPE
  /* RL2.1 CP2.1 (docs/realism/R2_grass.md): a blade bends over under its own
   * weight (arch) and a share of them lie across (lodge). Every draw is per
   * BLADE (`aBlade`, not the fan slot) so a blade's three fans always lodge
   * TOGETHER - a per-fan hash would split one blade across two directions.
   * The lodge yaw is the blade's own hash, never the wind or face frame: a
   * shared frame is a comb. OFF values (uArch = 0, uLodge.x = 0) make every
   * term here exactly 0 and leave live byte-identical by arithmetic. */
  /* ONE hash call, four independent draws out of its vec4 (grassHash's whole
   * point). Three separate calls were the first version and cost 0.8 ms at c1,
   * over the brief's 0.3 ms bar; the four values are unchanged in meaning. */
  // .x arch, .y lodge test, .z lodge degrees, .w lodge yaw - salt 21 and the .y test
  // are the CPU twin's (world/scatter/grassBlade.ts bladeOf), keep them in step.
  vec4 shape = grassHash(iIdx, aBlade, 21.0);
  float lodged = step(1.0 - uLodge.x, shape.y);
  float arch = mix(uArch.x, uArch.y, shape.x) *
               mix(1.0 - uArch.z, 1.0 + uArch.z, bl.lenFrac);
  bl.arch = mix(arch, uArch.y, lodged); // a lodged blade follows the ground
  bl.lodgeYaw = shape.w * TAU;
  bl.lodgeRad = lodged * radians(mix(uLodge.y, uLodge.z, shape.z));
  bl.height *= mix(1.0, uLodge.w, lodged);
  bl.stemH *= mix(1.0, uLodge.w, lodged);
#endif
}
