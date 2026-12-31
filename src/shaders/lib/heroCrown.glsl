/* heroCrown.glsl - the hero/stand oak crown light terms, shared by the mesh (heroShade.glsl)
 * and the far impostor (impostorLight.glsl) so the two can never drift apart.
 * Moved verbatim from heroShade.glsl so the impostor shades with the mesh's own terms.
 * Uniforms: uHero (.z leaf thickness), uHeroTint, uLabCrown (interiorDark, selfShadow,
 * sunClump, rakeRelief). Needs uKeyDir from the includer. */
uniform vec4 uHero;
uniform vec3 uHeroTint;
uniform vec4 uLabCrown;

/** How much of the crown's own depth darkening a LOW sun takes back, in [0, 1].
 * Both darkening terms below read the crown as if the light had no direction: AO has
 * no sun. That is right at noon and wrong at dusk, because a sun near the horizon
 * RAKES the crown - it travels along the leaf layers instead of through them, so it
 * reaches the interior and the far side that a steep sun cannot. The user's own two
 * photos are the evidence: crown/sunlit-grass is 0.41 at 10.5 h (ref1, high sun) and
 * 0.65 at 17.2 h (ref9, low sun) - the crown gets relatively BRIGHTER as the sun
 * falls, and a directional-free depth term drove ours the other way (0.509 -> 0.464).
 * The ramp is on the sun's own height (uKeyDir.y = sin elevation): relief 0 above
 * ~59 deg, full below ~9 deg, and 0.045 / 0.924 at the lab's two measured views
 * (10.5 h = 50 deg, 17.2 h = 15.5 deg). Scaled by uLabCrown.w, the lab's strength. */
float heroCrownRake() {
  return (1.0 - smoothstep(0.15, 0.85, uKeyDir.y)) * uLabCrown.w;
}

/** Interior dark by depth, then self-shadow on the side away from the sun. `depth` is
 * the caller's clamped `vDepth`, `n` the dome normal this fragment shades with. */
float heroCrownAo(float ao, float depth, vec3 n) {
  if (!any(greaterThan(uLabCrown.xyz, vec3(0.0)))) return ao;
  float bite = 1.0 - heroCrownRake();
  // A STEP across the inner three quarters of the crown, not a power of (1 - depth).
  // Powers were tried and both failed the same way: squared darkened the visible shell
  // with the core (p90 fell below the shipped oak), cubed left the mid-depth leaves
  // alone, and the dark decile sat at 19 no matter how hard the core was pushed -
  // because through a crown's silhouette most leaves sit at depth 0.4-0.6, which a
  // cubed term barely touches. This leaves the outer quarter untouched and spends
  // everything inside it, which is the shape the refs show.
  // Times (1 - facing): the refs' dark interior is deep AND not directly lit. Without
  // it, darkening by depth also darkens the mid-depth leaves the sun reaches through a
  // gap, and p90 fell with p10 every time the interior was pushed (121.6 / 67.7 in one
  // round, both below the shipped oak). Facing first, depth second, is what lets the
  // interior go black while the clumps stay bright.
  float facing = smoothstep(0.2, 0.8, dot(n, uKeyDir));
  float inner = smoothstep(0.0, 0.75, 1.0 - depth) * (1.0 - facing);
  // max(0, .): interiorDark is allowed past 1 (a core that goes to black), and the
  // multiplier must not be allowed to turn negative and start ADDING light.
  ao *= max(0.0, 1.0 - uLabCrown.x * inner * bite);
  // A crown has a far side and AO cannot know it, because AO has no sun. The dome
  // normal says which way this patch faces; the weight falls off at the shell so a
  // sunlit rim is never multiplied into the shade it is meant to sit beside.
  float away = 0.5 * (1.0 - clamp(dot(n, uKeyDir), -1.0, 1.0));
  return ao * (1.0 - uLabCrown.y * away * (1.0 - depth) * bite);
}

/** Key light back on the OUTER leaves facing the sun - the clumps the refs read as
 * bright yellow-green bumps on the sun side. */
vec3 heroCrownSun(vec3 lit, float depth, vec3 n) {
  if (uLabCrown.z <= 0.0) return lit;
  // The clump band, in NORMALISED crown depth (0 = centre, 1 = shell), not metres:
  // named because the numbers are the shape of the term, and a bare literal ramp on a
  // `depth` expression is what tools/arch_check.mjs counts as a hardcoded distance.
  const vec2 kClumpBand = vec2(0.15, 0.85);
  float face = max(dot(n, uKeyDir), 0.0);
  // (0.3 + 0.7 * face), not `face`: a leaf on the shell also sees the whole sky, and at
  // the lab's sun angles few of the crown's sun-facing leaves face the CAMERA, so a
  // term that needed both facings lit almost nothing (p90 crawled 113.8 -> 118.1 for a
  // 50 % bigger gain). The floor keeps the clumps broad; the facing still picks which.
  float rim = smoothstep(kClumpBand.x, kClumpBand.y, depth) * (0.3 + 0.7 * face);
  // Multiplicative, and that is the whole point: the refs' bright clumps are the
  // leaves that were ALREADY lit, so scaling lifts them and leaves the shaded interior
  // where it is. An additive term (the first version) lifted the mean and the p50 and
  // still left p90 lower than the shipped oak, because the darkening had already
  // multiplied everything under it.
  return lit * (1.0 + uLabCrown.z * rim);
}

// The forward-scatter lobe of a back-lit leaf (looking toward the sun), on top of the
// diffuse VEG_LEAF_TRANSMIT. Shared by the mesh and its impostor (impShadeTree).
const float HERO_BACK_LOBE = 0.3; // the /preview/ oak's value
vec3 heroBack(vec3 key, vec3 albedo, vec3 viewDir, float gain) {
  float trans = pow(max(dot(viewDir, -uKeyDir), 0.0), 8.0) * HERO_BACK_LOBE * uHero.z;
  return key * albedo * trans * uHeroTint * gain;
}
