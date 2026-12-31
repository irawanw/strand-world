/* forb/plume.glsl - the GRASS PLUME head (R2 CP2.7, docs/realism/R2_grass.md).
 * The head is TWO crossed quads the vertex shader stood on the stem tip; this
 * paints them from the baked seed-spike card (render/veg/plumeCardBake.ts,
 * published into the shared bundle as uPlumeCard + its alpha-weighted mean
 * uPlumeMean). The texture is ALPHA-TESTED at 0.5 - this pass has no blending,
 * discard keeps the depth buffer honest (the daisy's fringe, same contract).
 * Beyond uPlumeB.x metres the card is PAINTED flat with the mean: there the
 * spike is a few pixels and its texture would only shimmer as the camera moves
 * (the poppy's far-card rule, and the mean is the bake's, never a second copy).
 * Light: the file's head model (half-lambert on the card normal, the up-mixed
 * hemisphere, the sun's shadow through vegShadowKey); the species' extra
 * transmission is the line in main(). Inputs: vUv (card uv 0..1 from headPart),
 * vNormal, vHeadDist. All numbers: config/grass/plume.ts via forbUniforms. */
uniform sampler2D uPlumeCard;
uniform vec3 uPlumeMean; // the bake's alpha-weighted linear mean (U.uPlumeMean)
uniform vec2 uPlumeB; // (farM, transmit): uPlumeB.y is read in main(), not here

vec3 plumeHead(out vec3 headNrm) {
  headNrm = vNormal; // the card plane; the file's DoubleSide flip still applies
  if (vHeadDist > uPlumeB.x) return uPlumeMean;
  vec4 c = texture(uPlumeCard, vUv);
  if (c.a < 0.5) discard;
  return c.rgb;
}
