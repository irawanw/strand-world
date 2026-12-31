// impostorShade.wgsl - lighting of one impostor hit (hero proxies kind 4, forest trees kind 5).
// Port of SI shaders/impostor.rchit + the impostor branches of main.rgen. Inputs are the march
// results gImpAlb / gImpNormal / gImpVis (impostor.wgsl marchPlant).
//   - normal spread: the baked normal is shortened to |mean leaf normal| (vis.y), so Lambert gives
//     the texel's mean diffuse over leaves facing every way, not one flat hull facing;
//   - sky visibility: ao = bakedAo * mix(0.7, 1, a + 2/3 b.y) from vis.x / vis.z (interior leaves
//     see little sky);
//   - per-tree tint from the instance seed (treeTint, leaves only);
//   - transmission as a broad lobe 0.25 * (1 - n.L).
// SI's crown sheen (IMP_SHEEN 1.05 * Fresnel / 8 pi) is NOT ported: at our exposure it washed back-lit
// crowns to pale grey in views facing the sun.
// Shadow: the traced shadow (hero trees, ground) times the forest sun-depth map, sampled from a point
// 5 cm + 0.02 % of the hit distance toward the sun, as SI offsets an impostor's own shadow ray.

// X8 diagnostic: bare bark texels self-shadow in the forest sun map (the sun-depth march sees
// their own trunk). With the shadow at 0 the wood is lit only by the blue sky ambient and reads
// near-black blue against the game's tan bark. 1 = use the traced sun for wood, skip the map.
override WOOD_SUN_FIX: bool = false;
// X8 diagnostic: lift the hemisphere fill on bare bark so shadowed wood is not near-black blue
// against the game's tan mesh bark (the SI wood albedo is much darker than the live bark).
override BARK_AMBIENT_GAIN: f32 = 2.0;
override BARK_WARM: f32 = 0.7;

// Real bark is a field of narrow dark fissures between lighter ridges, not a smooth sine
// stripe. The bake atlas has almost no bark relief (one flat mid-grey texel family), so we
// synthesize it here in tree-local metres. 3D value noise, stretched along Y, gives vertical
// fissures with no azimuthal seam; the existing pcg/hash2 from camera.wgsl is the hash.
fn barkHash3(p: vec3i, seed: u32) -> f32 {
  var h = seed ^ (u32(p.x) * 0x9e3779b1u) ^ (u32(p.y) * 0x85ebca6bu) ^ (u32(p.z) * 0xc2b2ae35u);
  h = pcg(h);
  return f32(h) * (1.0 / 4294967295.0);
}
fn barkNoise3(p: vec3f, seed: u32) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(barkHash3(i, seed), barkHash3(i + vec3i(1, 0, 0), seed), u.x);
  let b = mix(barkHash3(i + vec3i(0, 1, 0), seed), barkHash3(i + vec3i(1, 1, 0), seed), u.x);
  let c = mix(barkHash3(i + vec3i(0, 0, 1), seed), barkHash3(i + vec3i(1, 0, 1), seed), u.x);
  let d = mix(barkHash3(i + vec3i(0, 1, 1), seed), barkHash3(i + vec3i(1, 1, 1), seed), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}

/** SI impostor.rchit: sky visibility a + 2/3 b.y from the baked visibility (x = a, z = b.y). */
fn impSkyAo(v: vec4f, bakedAo: f32) -> f32 {
  let skyVis = clamp(v.x + (2.0 / 3.0) * (v.z - 0.5) * 3.0, 0.0, 1.0);
  return bakedAo * mix(0.7, 1.0, skyVis);
}

/** Sun visibility of an impostor hit: traced (hero/ground) and the forest sun-depth map. */
fn impSunShadow(p: vec3f, t: f32, inst: Inst, ndl: f32, leafiness: f32) -> f32 {
  if (ndl <= 0.0 && leafiness <= 0.5) { return 0.0; }
  let L = g.sunDir.xyz;
  // Trunk fix (medium/big trees): the traced ray starts SELF_BIAS * R toward the sun so it does not
  // re-hit this tree's own baked trunk depth.
  let ivh = imps[plants[inst.mi.z].data.x & 0xFFu];
  let fixT = ((IMP_FILL_SKIP >> inst.mi.z) & 1u) == 0u;
  let sp = p + L * select(0.0, SELF_BIAS * ivh.centerRadius.w, fixT);
  let traced = select(1.0, 0.0, traceShadow(sp, L, 1.0e4));
  return forestCrownShade(p + L * (0.05 + t * 2e-4), traced);
}

/** Lit colour of an impostor hit. instIx indexes seeds[]; d = view ray; t = hit distance. */
fn shadeImpostor(p: vec3f, d: vec3f, t: f32, inst: Inst, instIx: u32, dbg: u32) -> vec3f {
  let ia = unpack4x8unorm(gImpAlb);
  let alb0 = ia.rgb * ia.rgb; // atlas stores sqrt(albedo)
  var nDir = normalize((inst.otw * vec4f(octDec2(unpack2x16snorm(gImpNormal)), 0.0)).xyz);
  if (dot(nDir, d) > 0.0) { nDir = -nDir; }
  let v = unpack4x8unorm(gImpVis);
  let leafiness = smoothstep(0.85, 1.0, alb0.g / max(alb0.r, 1e-4));
  let isBark = alb0.g < alb0.r * 0.95;
  var alb = alb0 * treeTint(seeds[instIx], leafiness);
  if (isBark) {
    // Tree-local metres: the pattern follows the instance's yaw. Furrows come from noise
    // stretched along Y (no azimuthal seam). A second octave adds fine roughness; its
    // frequency drops with distance to avoid aliasing on the far half of the forest.
    let lp = (inst.wto * vec4f(p, 1.0)).xyz;
    let seed = inst.mi.z + 7919u;
    let lod = clamp(t / 55.0, 0.0, 1.0);
    let furrow = barkNoise3(lp * vec3f(9.0, 0.7, 9.0), seed);
    let fine = barkNoise3(lp * mix(vec3f(30.0, 20.0, 30.0), vec3f(9.0, 6.0, 9.0), lod),
                          seed + 104729u);
    // Deliberately NO hard threshold: crossing a threshold in smooth noise makes closed
    // contour loops that read as a topo map. Two uncorrelated octaves give broken, irregular
    // bark instead. Cool the caramel tone toward the greyer live mesh bark.
    let relief = 0.70 + 0.30 * furrow + 0.22 * (fine - 0.5);
    alb *= relief * mix(0.72, 1.0, smoothstep(0.0, 3.0, lp.y));
    let grey = dot(alb, vec3f(0.30, 0.59, 0.11));
    alb = mix(vec3f(grey * 0.98, grey, grey * 0.80), alb, 0.55);
  }
  let L = g.sunDir.xyz;
  let ndl = dot(nDir, L) * clamp(v.y, 0.2, 1.0); // Lambert on the shortened normal
  let hostLit = g.hostKey.w > 0.5; // FS3: game light rig in module mode
  // FS3b: terrain uses albedo*keyColor*ndl (NO /PI); SI's BRDF divides by PI, so the
  // host key must carry PI to keep forest and ground under the same sun equally lit.
  let E = select(vec3f(1.0, 0.92, 0.80) * g.sunDir.w, g.hostKey.rgb * PI, hostLit);
  var sh = impSunShadow(p, t, inst, ndl, leafiness);
  if (WOOD_SUN_FIX && leafiness <= 0.5) { sh = 1.0; }
  var col = alb / PI * E * max(ndl, 0.0) * sh;
  if (leafiness > 0.5) {
    let trans = alb * imps[plants[inst.mi.z].data.x & 0xFFu].trans.rgb * leafiness;
    col += trans * 2.0 / PI * E * 0.25 * (1.0 - dot(nDir, L)) * sh;
  }
  var amb = select(mix(vec3f(0.05, 0.06, 0.035), vec3f(0.13, 0.20, 0.36), nDir.y * 0.5 + 0.5),
                   mix(g.hostGround.rgb, g.hostSky.rgb, nDir.y * 0.5 + 0.5), hostLit);
  // Bare bark: use the same colour key as the game's tan bark (warm ground bounce + sun tint)
  // instead of the blue sky ambient, which made shadowed trunks near-black blue.
  amb = mix(amb, g.hostGround.rgb * 2.5 + g.hostKey.rgb * 0.2, select(0.0, BARK_WARM, isBark));
  let ao = impSkyAo(v, ia.a);
  col += alb * amb * ao * select(1.0, BARK_AMBIENT_GAIN, isBark);
  if (dbg == 2u) { col = nDir * 0.5 + 0.5; }
  else if (dbg == 3u) { col = sqrt(alb) * 1.4; }
  else if (dbg == 4u) { col = vec3f(ao); }
  else if (dbg == 5u) { col = vec3f(sh); }
  else if (dbg == 10u) { col = alb / PI * E * max(ndl, 0.0) * sh + alb * amb * ao; }
  return col;
}
