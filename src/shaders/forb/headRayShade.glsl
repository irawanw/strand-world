/* headRayShade.glsl - the darkening a ray floret carries: its own fold band, the
 * edges, the root against the disc, the layer under the upper one, the cap's cast
 * shade and the band where a neighbour lies over it. Chunk of forbHead.frag.glsl
 * (include it after lib/hash.glsl, forb/headUniforms.glsl and the varyings).
 * Inputs: vAzim (the ray's own azimuth, the per-strap hash seed), vLayer,
 *   vRadial (its outward direction), vCast (side, width of the neighbour's band),
 *   vShade, uDaisyC.w, uPetalFoldShade, uNearShade, uNearRootTint, uPetalA.y,
 *   uDomeCast, uNearNeighbour / uNearNeighbourAmt, uKeyDir.
 * Outputs: col darkened in place. All darkening, no specular, no albedo change.
 * Invariants:
 *   - the midrib is SHADING, never a painted line, and its strength varies strap
 *     to strap so no two rays carry the same band;
 *   - the crossing band lands on SOME straps only (the hash is on the RECEIVING
 *     strap): a band on every one of them is a grey ring, not a sward.
 * How to change safely: keep every term a multiply or a mix toward a cool grey;
 *   anything that brightens a ray belongs in petalColour, not here. */

void rayDarken(inout vec3 col, float lat, float t) {
  /* The midrib is SHADING, not a painted line: a wide soft Gaussian (uPetalFold
   * .x strength, .y width as a share of the half-strap) whose strength varies
   * strap to strap, so no two rays carry the same band. */
  float foldK = 0.35 + 1.05 * hash12(vec2(vAzim * 57.3, 5.0));
  col *= 1.0 - uDaisyC.w * uPetalFoldShade.x * foldK
    * exp(-pow(lat / max(uPetalFoldShade.y, 1e-3), 2.0));
  col *= mix(1.0, uNearShade.z, pow(abs(lat), 3.0));
  col *= mix(1.0, uNearShade.y, t * t);
  // the root shade hugs the first 7 % of the ray (exp(-t*14)); at exp(-t*5) it
  // ran a third of the way up each strap and read as a stripe at the disc edge
  col *= 1.0 - uNearShade.w * exp(-t * 14.0);
  // the root leaves the receptacle, not a white stem: greyer, a trace of green,
  // gone by the first eighth of the strap
  col = mix(col * uNearRootTint, col, smoothstep(0.0, 0.14, t));
  // the lower ring only reads darker when a second ring actually lies over it
  col *= mix(1.0, uNearShade.x, (1.0 - step(1.5, vLayer)) * step(0.5, uPetalA.y));
  /* The cap's own cast shade, with no shadow pass: the dome is uDome.y tall at
   * uDome.x radius, so a ray whose OWN radial direction points away from the sun
   * lies under its flank near the root. The reach grows as the sun drops; this is
   * what gives a head in open shade a lit side and a shaded side. */
  vec2 sunAz = normalize(uKeyDir.xz + vec2(1e-4, 0.0));
  float away = smoothstep(0.4, -0.7, dot(sunAz, normalize(vRadial.xz + vec2(1e-4, 0.0))));
  float reach = mix(uDomeCast.y * 0.25, uDomeCast.y, 1.0 - clamp(uKeyDir.y, 0.0, 1.0));
  col *= 1.0 - uDomeCast.x * away * (1.0 - smoothstep(reach * 0.2, reach, t));
  /* The crossing band, with no shadow pass: every ray pitches by its own angle,
   * so the vertex shader hands down WHICH edge the next ray lies over (vCast.x)
   * and how wide that band is (vCast.y). Only SOME straps overhang their
   * neighbour - the hash is on the receiving strap - because a band on every one
   * of them is a grey ring, not a sward. Soft edges, cool colour: this is the
   * head's main depth cue now that the midrib is no longer a dark line. */
  float caster = step(0.62, hash12(vec2(vAzim * 71.0, 17.0)));
  float over = caster
    * (1.0 - smoothstep(0.15, 1.0, abs(lat - vCast.x) / max(vCast.y, 1e-3)));
  over *= 1.0 - smoothstep(0.75, 1.0, t);
  col = mix(col, uNearNeighbour * uNearNeighbourAmt * vShade, over);
}
