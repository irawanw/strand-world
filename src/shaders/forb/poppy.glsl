/* forb/poppy.glsl - the POPPY far card (docs/G13_HABITAT.md 7), moved out of
 * forb.frag.glsl's headAlbedo when the grass plume (R2 CP2.7) needed the file's
 * last lines. Four broad petals in a shallow bowl, so far off the card it is a
 * red disc with ONE dark dot in it - the brief's own description of a poppy at
 * field distance. No ray carving and no veins: a head at 20 m is 3 px and any
 * structure there shimmers as the camera moves. The margin is lobed by
 * cos(4*th) so the circle breaks into four at 10-25 px.
 * Inputs: r, th the frag computed from the rotated card uv, rot the head's own
 * spin. Uniforms: uPoppyCard / uPoppyPetal / uPoppyDotCol (forbUniforms.ts). */

vec3 poppyCard(vec2 q, float r, float th, float rot, out vec3 headNrm) {
  headNrm = vNormal;
  float lobed = 1.0 - uPoppyCard.y * (0.5 + 0.5 * cos(th * 4.0 + rot));
  if (r > lobed) discard;
  float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))) + uPoppyCard.z;
  float onDot = 1.0 - smoothstep(uPoppyCard.x - aa, uPoppyCard.x + aa, r);
  return mix(uPoppyPetal, uPoppyDotCol, onDot);
}
