/* forb/yarrow.glsl - one YARROW BUNCH: one SOFT DOME of the flat-topped corymb.
 * Included by forb.frag.glsl after the varyings and the uYarrow* uniforms
 * (config/forbHeads.ts, head.bunches.yarrow = 5 overlapping cards per stem).
 * Inputs: the card coordinates q/r/th, vSeed, vBunch, vTanA/vTanB, vNormal.
 * Output: linear albedo and the dome's shading normal.
 * Invariants: NO screen-space pattern and NO dither anywhere - the head is a few
 * pixels at 12 m and a few dozen at 4 m, so everything here is a shape that
 * survives minification: a dome silhouette (the coverage 50 % line), a dark skirt
 * where domes overlap, one per-bunch tone, and a normal pushed toward world up.
 * How to change safely: keep it monotone in r (no periodic term), keep every
 * per-bunch hash on vBunch/vSeed, and never re-add a discard inside the dome -
 * the hand-off to the near mesh (nearYarHandoff) is what removes the card close
 * up, not holes in it. */
vec3 yarrowBunch(vec2 q, float r, float th, out vec3 headNrm) {
  /* ragged outline: two low azimuth harmonics, phase hashed per bunch, amplitude
   * uYarrowA.w of the radius. This is the only irregularity the silhouette gets. */
  float ph1 = hash12(vec2(vSeed, vBunch + 1.0)) * 6.2831853;
  float ph2 = hash12(vec2(vSeed, vBunch + 9.0)) * 6.2831853;
  float rim = 1.0 + uYarrowA.w * (0.6 * sin(th * 3.0 + ph1) + 0.4 * sin(th * 5.0 + ph2));
  float rn = r / max(rim, 1e-3); // 0 at the dome centre, 1 at its wobbled rim
  /* Coverage falls from the plateau (uYarrowA.x) to nothing at the rim, and the
   * silhouette is that fall's 50 % line - a SOFT EDGE, not a dither. Round 4's
   * game plate showed the old cell grid reading as a stippled checker from 4 to
   * 12 m, which is what this replaced. */
  float skirt = smoothstep(uYarrowA.x, 1.0, rn);
  if (skirt > 0.5) discard;
  /* the gaps: every skirt darkens toward its edge (uYarrowA.y) and the LOWER rim
   * darkens again (uYarrowA.z), so where two domes overlap the reader sees a
   * crease, and the mass sits on a shaded underside instead of glowing round. */
  float qy = rn * sin(th); // -1 at the bottom of the card, +1 at the top
  float under = skirt * (0.55 + 0.45 * smoothstep(0.0, -0.6, qy));
  float tone = 1.0 - uYarrowB.y * hash12(vec2(vSeed, vBunch + 31.0));
  vec3 col = uYarrow * mix(1.0, uYarrowA.y, skirt) * mix(1.0, uYarrowA.z, under) * tone;
  /* a hint of gold left at the plateau centre: a few-pixel cap keeps a warm heart
   * without the whole head going yellow at a distance. */
  col = mix(col, uYarrowGold, uYarrowB.z * (1.0 - smoothstep(0.0, 0.5, rn)));
  /* the normal: domed outward at the skirt (uYarrowC.x) AND pushed toward world
   * up (uYarrowB.x), so the cap faces the sky and reads as a level plate of light
   * the way the near florets do, instead of a card catching a grazing sun. */
  vec3 tanR = r > 1e-4 ? normalize(vTanA * q.x + vTanB * q.y) : vTanA;
  headNrm = normalize(
    vNormal + tanR * (uYarrowC.x * rn * rn) + vec3(0.0, uYarrowB.x, 0.0)
  );
  return col;
}
