/* grass/bladePlace.glsl - stage 1: where a slot's blade stands, and whether it
 * is drawn at this distance.
 *
 * Reads: attributes aBlade/aFan (+ iIdx/iOriginXZ/iQuality, or NEAR's aWrapO),
 *   uniforms in bladeUniforms.glsl "placement".
 * Writes: bl.h/g/k, xz, cell, isTussock, d, nearFanGrow, share, rank.
 * Returns false when the blade is rejected (the caller leaves gl_Position
 *   outside the clip volume, so a rejected blade costs no fragments).
 * CPU twin: `bladeOf` in src/world/scatter/grass.ts (same order, same hashes).
 * Debug: `?dbg=` population views in grass.frag.glsl.
 * How to change safely: the rank test must stay a pure function of (slot, d),
 *   so a tier is a PREFIX of one sequence and thins in place. */

/** Root position of this slot: R2 point + jitter in its patch, or the NEAR
 * lattice point wrapped into the camera window. */
vec2 bladeRootXZ(Blade bl) {
#ifdef NEAR
  // The fixed-world lattice point wrapped into the camera's window (CPU twin
  // nearWrap.ts): planted, never riding with the camera, and it only wraps at
  // the window edge, past the end of the fade.
  return uWinMin + mod(aWrapO - uWinMin, vec2(uW)) + (bl.h.xy - 0.5) * uJitterM;
#else
  // R2 with a per-patch offset: a lattice would draw the same cell centres in
  // every patch, which reads as rows and as the 8 m patch grid.
  vec2 off = grassHash(iIdx, 0.0, 5.0).xy;
  vec2 r2 = fract(off + (aBlade + 0.5) * vec2(R2_X, R2_Z));
  vec2 local = fract(r2 + (bl.h.xy - 0.5) * (0.6 / sqrt(uBladesNear))) * uPatchM;
  return iOriginXZ + local;
#endif
}

#ifdef HABITAT_CLUMP
/** The tuft's outline, concentric square -> disk. A blade sits at angle th and
 * radius r in cell units; the SQUARE cell's boundary radius in that direction is
 * 0.5/max(|cos th|,|sin th|) and the inscribed disk's is 0.5, and uClumpRound
 * mixes the two. The point is then pushed back to the disk's 0.5, so at round=1
 * the corners draw in and a block becomes a clump of the same area, and the whole
 * sward stops reading as a checkerboard. uClumpShape.xy put x sine lobes (y of
 * them, phase from the cell) on that radius, so the edge is a plant, not a coin. */
vec2 bladeClumpRound(vec2 q, vec2 cell) {
  float r = length(q);
  if (r <= 1.0e-4) return q;
  vec2 dir = q / r;
  float rad = mix(0.5 / max(abs(dir.x), abs(dir.y)), 0.5, uClumpRound);
  rad *= 1.0 + uClumpShape.x * sin(uClumpShape.y * atan(dir.y, dir.x) + hash12(cell + 7.7));
  return dir * min(r, rad) * (0.5 / max(rad, 1.0e-3));
}

/** Where the sward gives out. The shipped rule is a coin flip PER CELL, and a coin
 * flip on a SQUARE cell cuts square holes on a grid; with a field cell named the
 * cut is taken at the BLADE, so the bare ground's edge is the fbm's own contour -
 * a patch of ground, never a square. */
bool bladeClumpEmpty(vec2 cell, vec2 xz) {
  if (uClumpShape.z <= 0.0) return hash12(cell + 37.13) < uClumpEmpty;
  return fbm2(xz / uClumpShape.z) < uClumpShape.w;
}
#endif

/** Clumping: a uTussockShare of the slots are tussocks, pulled toward the
 * jittered centre of their clump cell; empty cells reject their tussocks. The
 * cell is world-aligned (not patch-aligned), so clumps cross patch lines. */
bool bladeClump(inout Blade bl) {
  float pop = grassHash(iIdx, aBlade, 8.17).w;
  // clump zones: tufts thick in some places, plain carpet in others (uClumpZone)
  float zone = smoothstep(0.25, 0.75, grassRotNoise(bl.xz, uClumpZone.x, 61.7));
  bl.isTussock = step(pop, uTussockShare * mix(uClumpZone.y, uClumpZone.z, zone));
  bl.cell = floor(bl.xz / uClumpCellM);
  /* Single exit: the GLSL->TSL rewrite nests a trailing `return true` INSIDE
   * the outer `if (isTussock > 0.5)`, so every non-tussock blade reads false
   * and is culled on WebGPU (clumps with bare gaps, 65% of the sward gone).
   * `keep` is identical in GLSL and TSL; `else if` keeps the empty-cell reject
   * mutually exclusive with the pull. */
  bool keep = true;
  if (bl.isTussock > 0.5) {
#ifdef HABITAT_CLUMP
    vec2 cA = hash22(bl.cell);
    vec2 centre = (bl.cell + 0.5 + (cA - 0.5) * uClumpJitter) * uClumpCellM;
    if (bladeClumpEmpty(bl.cell, bl.xz)) {
      keep = false;
    } else if (uClumpPull > 0.0) {
      float size = mix(uClumpSize.x, uClumpSize.y, hash12(bl.cell + 13.31));
      vec2 off = bl.xz - centre;
      if (uClumpRound > 0.0) off = bladeClumpRound(off / uClumpCellM, bl.cell) * uClumpCellM;
      bl.xz = centre + off * (1.0 - uClumpPull) * size;
    }
#else
    if (hash12(bl.cell + 37.13) < uClumpEmpty) {
      keep = false;
    } else if (uClumpPull > 0.0) {
      vec2 cA = hash22(bl.cell);
      float size = mix(uClumpSize.x, uClumpSize.y, hash12(bl.cell + 13.31));
      vec2 centre = (bl.cell + 0.5 + (cA - 0.5) * uClumpJitter) * uClumpCellM;
      bl.xz = centre + (bl.xz - centre) * (1.0 - uClumpPull) * size;
    }
#endif
  }
  return keep;
}

/** NEAR lattice only: past the density knee, fans 1-2 dissolve per slot and
 * fan over [r0, r0 + 1.5 m], growing out of the sward instead of popping. */
bool bladeNearFanKeep(inout Blade bl) {
#ifdef NEAR
  if (bl.d > uFarM) return false; // window corners lie outside the far fade
  if (aFan > 0.5) {
    vec4 f4 = grassHash(iIdx, aBlade, 4.71);
    float fKeep = aFan < 1.5 ? f4.x : f4.y;
    float fCut = smoothstep(bladeR0M(), bladeR0M() + 1.5, bl.d);
    if (fKeep < fCut) return false;
    bl.nearFanGrow = smoothstep(fCut, fCut + 0.15, fKeep);
  }
#endif
  return true;
}

/** Stage 1 entry: hashes, root position, clumping, distance share.
 * share(d) = iQuality * clamp((r0/d)^2, uRankSMin, 1) (CPU twin:
 * grassLayout.ts); a slot survives iff its rank in the R2 sequence is below it. */
bool bladePlace(inout Blade bl) {
  bl.h = grassHash(iIdx, aBlade, 1.0);
  bl.g = grassHash(iIdx, aBlade, 2.0);
  bl.k = grassHash(iIdx, aBlade, 3.0);
  bl.xz = bladeRootXZ(bl);
  if (!bladeClump(bl)) return false;
  bl.d = distance(bl.xz, uCamXZ);
  if (!bladeNearFanKeep(bl)) return false;
  /* CP2.5c: the formula moved to lib/bladeCover.glsl so the ground can stand in for the
   * blades with the SAME fade. max(share, uRankSMin) is the old clamp verbatim:
   * bladeShareAt is exactly 1 inside r0 and (r0/d)^2 < 1 outside it, so the clamp to 1
   * was already a no-op. uBladeCover.x is set next to uRankSMin in grassSystem.ts. */
  bl.share = iQuality * max(bladeShareAt(bl.d), uRankSMin);
  bl.rank = (aBlade + 0.5) / uBladesNear;
  bool kept = bl.rank <= bl.share;
#ifdef REAL_CARDS
  /* RP4 (planner 08:45): the clump-card hand-over is DELETED - no 2D crossed-quad
   * grass faraway. The blades are never cut for a card; they run whole to their own
   * farM and the aerial/reveal fades below carry them out (dithered, no pop). The
   * REAL_CARDS define stays: it also gates the ground shell/floor real terms and uAir. */
  /* FIX.1 (planner 04:15, the user's aer1 plate): above AIR_FADE_V1.farM of ground
   * nothing here is geometry. The share shrinks, so blades drop out in RANK order -
   * the same thinning bladeShareAt() already does with distance, so the fade adds no
   * new pop and no new hash. `kept &&` is load-bearing: without it this would hand
   * back the slots the card cut just took. uAir is exactly 0 at eye level, which is
   * what leaves every walking plate (c1/h1/f1/m1/tt1) untouched. */
  if (kept && uAir > 0.0) {
    kept = bl.rank <= bl.share * (1.0 - uAir);
  }
#endif
  /* RL2.9c (config/grass/reveal.ts): the arrival ramp. A patch's instance record is
   * written the first rebuild after it passes the draw tests, so without this the
   * whole patch is at full strength in that one frame - the pop the detector counts
   * (real 12-16 screen regions on the c1 walk vs live's 3, and NO kill arm - CARDS,
   * MINPX, STANDIN, AIR, PLUME, SWARD - took the count to live's, so the owner is
   * the arrival itself, not a feature riding on it). The ramp multiplies the
   * patch's SHARE and the rank gate is re-tested, so a half-revealed patch draws
   * exactly the blades a patch of that share draws: the same R2 rank order the
   * distance fade already uses, so no new hash and no new dither. `kept &&` is
   * load-bearing, as with uAir: it must not hand back the slots the card cut just
   * took. uGrassRevealS is 0 on a live page and under `?rk=REVEAL`, so live skips
   * the multiply (and x 1.0 is exact anyway) and its plates stay bit-identical; the
   * NEAR lattice pins iBirth = -1000, which is 1 on the first compare. */
  if (kept && uGrassRevealS > 0.0) {
    kept = bl.rank <= bl.share * grassReveal(iBirth);
  }
  return kept;
}
