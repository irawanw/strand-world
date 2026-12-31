/* forbHeadPoppy.frag.glsl - paint the near POPPY head
 * (nearHeadPoppyGeometry.ts + forbHeadPoppy.vert.glsl), against
 * docs/G13_HABITAT.md 7 and reference/hq_ref2.jpg (close, soft light).
 *
 * Purpose: the poppy reads on three things - a RED that stays red (the photo's petal is
 *   (252,68,39) lit and (250,50,25) in the fold: the fold is a DEEPER, more saturated
 *   red, not a darker one, and a multiplier turns it brown), a CENTRE that reads as a
 *   dark ring around a yellow-green disc, and TRANSLUCENCY: a thin petal backlit goes
 *   orange, which is what makes a poppy field glow.
 * Inputs (varyings): vWorld/vNormal/vViewZ (lib/vegFrag.glsl), vCard (the part's own
 *   frame; for the stigma crown it is (cos, sin) of the ring angle), vKeep, vShade,
 *   vKind (0 petal, 1 stamen, 2 ovary, 3 crown, 4 bud, 5 crook), vRnd, vRadial.
 * Uniforms (all from config/forbNearHeadPoppy.ts via nearHeadPoppyMaterial.ts):
 *   uPetal / uPetalDeep / uPetalFold / uPetalSun   the petal's lit (252,68,39), fold
 *              (250,50,25), edge crease (192,33,39) and
 *     hard-sun (224,25,11) triples, LINEAR
 *   uDeep   the basal blotch and the shadow under the petals (60,16,10)
 *   uStamen the stamens (93,19,14) - near black, the brief's own words
 *   uOvary / uStigma   the urn and its crown (232,203,31), the stigma rays purple
 *   uBudCol / uCapsule   the hairy ovoid (216,205,133) and the ripe urn (118,92,55)
 *   uStem   the crook (158,151,36)
 *   uTransmit   the backlit orange (255,120,40)
 *   uPaint  (petalHold, blotchLen, blotchShare, transmitGain)
 *   uLight  (shadeFloor, ambGain, keyGain, veinCount)
 *   uFuzz   (budFringe, budFuzzFreq, stigmaRays, stigmaWidth)
 * Outputs: gl_FragColor in the renderer's output space, alpha the petal/bud coverage.
 * Invariants: the petal's silhouette IS the mesh (the builder baked the obovate
 *   outline), so no SDF cut runs here and the only alpha work is the bud's hair fringe;
 *   the light and dark ends come from the RAMP between the photo triples, never from a
 *   multiplier on a single colour; the hash (vRnd) is per PART, never per pixel.
 * How to change safely: every number is in config/forbNearHeadPoppy.ts + TUNING.md. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"

varying vec3 vRadial;
varying float vKind;
varying float vRnd;
varying float vShade;
varying vec2 vCard;

uniform vec3 uPetal;
uniform vec3 uPetalDeep;
uniform vec3 uPetalFold; // the crease along the petal's two edges (192,33,39)
uniform vec3 uPetalSun;
uniform vec3 uDeep;
uniform vec3 uStamen;
uniform vec3 uOvary;
uniform vec3 uStigma;
uniform vec3 uBudCol;
uniform vec3 uCapsule;
uniform vec3 uStem;
uniform vec3 uTransmit;
uniform vec4 uPaint; // petalHold, blotchLen, blotchShare, transmitGain
uniform vec4 uLight; // shadeFloor, ambGain, keyGain, veinCount
uniform vec4 uFuzz; // budFringe, budFuzzFreq, stigmaRays, stigmaWidth
uniform float uCaps; // the share of plants whose bud has ripened into a capsule

/** the petal's own paint: the lit/fold ramp, the fine radial veins, the wavy fold near
 * the base and the edges, and the optional dark basal blotch. */
vec3 petalPaint(float hl) {
  float u = vCard.x; // -1..1 across the petal
  float t = vCard.y; // 0 base .. 1 tip
  float ramp = clamp(uPaint.x + (1.0 - uPaint.x) * hl * hl, 0.0, 1.0);
  vec3 col = mix(uPetalSun, uPetal, ramp);
  /* the fold: the photo's is a deeper red, so it is a MIX toward the fold triple, not
   * a darkening - strongest at the base and along the two edges */
  /* the fold hugs the seat and the two margins only. It used to run to t = 0.45,
   * which painted the inner half of all four petals dark and read as four black
   * sails seen from above (hq_ref2's base is only a shade deeper red) */
  float fold = smoothstep(0.22, 0.0, t) + smoothstep(0.62, 1.0, abs(u));
  col = mix(col, uPetalDeep, clamp(fold, 0.0, 1.0) * 0.35);
  /* and the crease right on the margin is a shade darker still - hq_ref2's edge reads
   * (192,33,39) against a lit petal of (252,68,39), so it is a second, narrower mix */
  col = mix(col, uPetalFold, smoothstep(0.72, 1.0, abs(u)) * 0.4);
  /* the veins: fine radial lines, the same count the builder rippled the surface with */
  float veins = 0.5 + 0.5 * cos(u * uLight.w * 3.14159265);
  /* pow() turns the cosine band into a THIN line: hq_ref2's veins are about 1 mm on a
   * 12 cm petal, and a raw cosine reads as a wide stripe at the 45 deg crop */
  veins = pow(veins, 3.0);
  col *= 1.0 - 0.5 * veins * smoothstep(0.1, 0.75, t);
  /* the basal blotch, on blotchShare of plants (0 for the hq_ref2 look) */
  float blotch = (1.0 - smoothstep(uPaint.y * 0.6, uPaint.y, t)) * step(vRnd, uPaint.z);
  col = mix(col, uDeep, blotch * 0.85);
  return col;
}

/** one flat single-colour part (a stamen, a crook), lit on the same terms as the rest
 * of the head so the two can never sit in different light. */
vec3 flatPart(vec3 albedo, vec3 amb, vec3 key, float diffuse) {
  return vegAtmosphere(albedo * (amb + key * diffuse * uLight.z), vWorld, vViewZ);
}

/** the stigma crown: a flat disc of yellow-green with 8-12 purple rays across it. */
vec3 crownPaint() {
  float ang = atan(vCard.y, vCard.x);
  float rr = length(vCard);
  float rays = abs(fract(ang / 6.2831853 * uFuzz.z + 0.5) - 0.5) * 6.2831853 / uFuzz.z;
  float on = 1.0 - smoothstep(uFuzz.w * 0.35, uFuzz.w, rays);
  /* the rays are the STIGMA, sitting on the outer part of the disc like the spokes of
   * a small wheel; the middle of the crown stays plain yellow-green (the first plate
   * painted them from the axis out and the crown read as a striped wheel) */
  float where = smoothstep(0.42, 0.62, rr);
  vec3 col = mix(uOvary, uStigma, on * where);
  return mix(col, uOvary * 1.15, smoothstep(0.92, 1.0, rr));
}

void main() {
  dissolve(vKeep);
  vec3 n = normalize(vNormal);
  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uLight.y;
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float diffuse = mix(uLight.x, 1.0, hl * hl);
  float kind = vKind;

  /* the crook and the stamens are flat single colours: neither is wide enough to
   * carry a ramp, and the stamens are the near-black the brief names */
  if (kind > 0.5 && kind < 1.5) {
    gl_FragColor = vec4(flatPart(uStamen * 1.2, amb, key, diffuse), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  if (kind > 4.5) {
    gl_FragColor = vec4(flatPart(uStem, amb, key, diffuse), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  vec3 albedo;
  if (kind > 2.5 && kind < 3.5) {
    albedo = crownPaint();
  } else if (kind > 1.5 && kind < 2.5) {
    albedo = uOvary;
  } else if (kind > 3.5) {
    /* the bud: a pale hairy ovoid, or a ripe urn at capsuleShare of plants. The fuzz
     * rides the silhouette rim, where a real bud's hairs are. */
    float rim = 1.0 - clamp(dot(n, view), 0.0, 1.0);
    float hairs = 0.5 + 0.5 * sin(vCard.x * uFuzz.y * 6.2831853 + vRnd * 12.0);
    albedo = mix(uBudCol, uCapsule, step(vRnd, uCaps));
    /* longitudinal seams: on the ovoid vCard.x runs -1..1 once around the axis, so this
     * cosine is eight ribs, which is what hq_ref2's bud shows; without them the ovoid
     * reads as a flat cream cut-out */
    albedo *= 0.9 + 0.1 * cos(vCard.x * 3.14159265 * 8.0);
    albedo *= 1.0 - 0.62 * smoothstep(1.0 - uFuzz.x, 1.0, rim) * hairs;
    /* bristles: on the last sliver of the silhouette, drop every other hair, so the
     * ovoid's edge is toothed instead of a clean cut-out (hq_ref2's bud is fringed) */
    if (rim > 1.0 - uFuzz.x * 0.35 && hairs < 0.42) discard;
  } else {
    albedo = petalPaint(hl);
  }

  vec3 lit = albedo * (amb + key * diffuse * uLight.z) * vShade;
  /* translucency: the sun coming THROUGH a thin petal, seen from the far side. This is
   * the term that makes a poppy field read as fire rather than as red cards. */
  float back = pow(clamp(dot(-n, uKeyDir), 0.0, 1.0), 1.6);
  float through = back * (0.35 + 0.65 * (1.0 - hl));
  float isPetal = step(kind, 0.5);
  lit += uTransmit * key * through * uPaint.w * isPetal;

  gl_FragColor = vec4(vegAtmosphere(lit, vWorld, vViewZ), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
