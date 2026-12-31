// impostor.wgsl - P4: SI impostor.rint + impostor.rchit, lowered into functions called by
// siMain.wgsl's traversal. The plant AABB is a TLAS kind-4 instance; marchFrame is the SOURCE of
// truth for both primary and shadow rays (a shadow ray uses layered=true, frontOnly=true).
struct ImpInfo {
  centerRadius: vec4f, // xyz centre (tree space), w radius
  bmin: vec4f,         // xyz AABB min, w species index
  bmax: vec4f,
  trans: vec4f,        // mean leaf transmission, w = cull distance
  imeta: vec4u          // grid, res, mips, (lodScale bits)
};
struct PlantRec { r0: vec4f, r1: vec4f, r2: vec4f, data: vec4u }; // data.x = variant | seed<<8

@group(0) @binding(15) var albedoTex: texture_2d_array<f32>;
@group(0) @binding(16) var ndTex: texture_2d_array<f32>;
@group(0) @binding(17) var visTex: texture_2d_array<f32>;
@group(0) @binding(18) var linSamp: sampler;
@group(0) @binding(19) var<uniform> imps: array<ImpInfo, 4>;
@group(0) @binding(20) var<uniform> plants: array<PlantRec, 4>;

struct Ctx { vid: u32, c: vec3f, R: f32, N: f32, res: f32, lod: f32, marchLod: f32, thr: f32 };
struct March { hit: bool, t: f32, uv: vec2f };

fn hemiOctEncode2(d0: vec3f) -> vec2f {
  var d = vec3f(d0.x, max(d0.y, 0.0), d0.z);
  d = d / max(abs(d.x) + abs(d.y) + abs(d.z), 1e-8);
  return vec2f(d.x + d.z, d.x - d.z) * 0.5 + 0.5;
}
fn octDec2(e: vec2f) -> vec3f {
  var v = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (v.y < 0.0) {
    let p = (vec2f(1.0) - abs(v.zx)) * vec2f(select(-1.0, 1.0, v.x >= 0.0), select(-1.0, 1.0, v.z >= 0.0));
    v = vec3f(p.x, v.y, p.y);
  }
  return normalize(v);
}
fn frameDir2(cell: vec2f, N: f32) -> vec3f {
  let o = cell / (N - 1.0) * 2.0 - 1.0;
  let p = vec2f(o.x + o.y, o.x - o.y) * 0.5;
  return normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}
struct Basis { r: vec3f, u: vec3f };
fn frameBasis2(f: vec3f) -> Basis {
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, -1.0), abs(f.y) > 0.999);
  let r = normalize(cross(up, f));
  return Basis(r, cross(f, r));
}
fn atlasUV2(m: Ctx, cell: vec2f, uv: vec2f) -> vec2f {
  let pad = exp2(m.lod) * 0.5 / m.res;
  return (cell + clamp(uv, vec2f(pad), vec2f(1.0 - pad))) / m.N;
}
fn inFrame2(uv: vec2f) -> bool { return all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)); }

fn solid2(m: Ctx, cell: vec2f, s: vec3f, bias: f32, thick: f32) -> bool {
  if (!inFrame2(s.xy)) { return false; }
  var dz = textureSampleLevel(ndTex, linSamp, atlasUV2(m, cell, s.xy), i32(m.vid), m.marchLod).ba;
  if (gFill > 0.0 && dz.y <= 0.02) {
    // fill: a hole texel inside the crown envelope takes the coarse mip's depth surface
    let dc = textureSampleLevel(ndTex, linSamp, atlasUV2(m, cell, s.xy), i32(m.vid), envMip(m)).ba;
    if (smoothstep(IMP_ENV_LO, IMP_ENV_HI, dc.y) > 0.0) { dz = vec2f(dc.x, 1.0); }
  }
  let z = dz.x * 2.0 - 1.0; // ND.b stored as depth*0.5+0.5 ([-1,1] range)
  if (!(dz.y > 0.02 && s.z <= z - bias && (thick <= 0.0 || s.z >= z - thick))) { return false; }
  // User 11-21 "needle ... with main body trunk, specific angle only": the thick crown shell also
  // extruded the TRUNK deep into the frame, so an off-angle ray entered it from the side beside its
  // real outline (detached vertical bars). Bark texels keep a thin shell; leaves keep the thick one.
  if (IMP_BARK_THIN && thick > IMP_BARK_SHELL && s.z < z - IMP_BARK_SHELL) {
    let al = textureSampleLevel(albedoTex, linSamp, atlasUV2(m, cell, s.xy), i32(m.vid), m.marchLod).rgb;
    if (al.g < al.r * IMP_BARK_G) { return false; }
  }
  return true;
}
fn envMip(m: Ctx) -> f32 { return select(min(m.marchLod + 2.0, 4.0), IMP_ENV_MIP, IMP_ENV_MIP >= 0.0); }
// User 11-21: "reduce sky on crown 80%" (medium + big impostors; small tree untouched).
// Inside the crown, see-through drops to (1 - IMP_FILL) of what the bake gives:
// c' = 1 - (1 - IMP_FILL) * (1 - c). Weight w comes from a 2-mips-coarser coverage, so the
// crown INTERIOR fills while the silhouette edge (low coarse coverage) keeps its original shape.
// HARD RULE (user 11-21 22:00 'sky in the crown must never come back'): these DEFAULTS are the
// accepted crown look, so a pipeline that forgets to pass constants (F2a forest FS did) cannot
// regress to the old see-through crown. Change them only together with siMain.ts and a crown-sky gate.
override IMP_FILL: f32 = 0.0;
var<private> gCrownFix: bool = false;
/** FX7: > 0 inside the forest sun-depth pass = that cascade's texel (m). A shadow map's footprint
 * is its own texel, not the camera distance, so the drawn mips must not change as the camera moves. */
var<private> gShadowFoot: f32 = -1.0;
override DBG_THR: f32 = 0.5;    // accepted crown look (user 11-21); <0 = stochastic
override DBG_STEPS: i32 = 40;   // debug: primary march steps
override DBG_LOD: f32 = -1.0;   // debug: forced march mip (<0 = auto)
override DBG_SHELL: f32 = 1.0;  // accepted thick crown shell (user 11-21 crown fix); 0 = off (SI)
override IMP_FILL_SKIP: u32 = 1u;  // bitmask of plant indices left untouched (small tree 0 = accepted)
override IMP_FILL_SHADOW: bool = false; // also densify the crown for shadow rays (self-shadow like the small tree)
override IMP_ENV_MIP: f32 = -1.0; override IMP_ENV_LO: f32 = 0.25; override IMP_ENV_HI: f32 = 0.6;
override IMP_VPAR: f32 = 0.0; override IMP_VANCH: f32 = 0.0; var<private> gPrimary: bool = false;
// User 11-21 trunk needles: bark texels (atlas albedo not green: g < r * IMP_BARK_G) keep a thin
// IMP_BARK_SHELL slab and primary rays step at IMP_STEP_SHELL so the march cannot skip it.
// ?bark=0 = 8caeaf8b behaviour. DBG_PICK1 (?pick1=1): nearest frame only, shows the needles clearly.
override IMP_BARK_THIN: bool = true; override IMP_BARK_G: f32 = 1.08; override IMP_BARK_SHELL: f32 = 0.12;
override IMP_STEP_SHELL: f32 = 0.12; override DBG_PICK1: bool = false;
var<private> gFill: f32 = 0.0;     // set per marchPlant call (0 for shadow rays / skipped trees)
fn coverageAt2(m: Ctx, cell: vec2f, uv: vec2f) -> f32 {
  if (!inFrame2(uv)) { return 0.0; }
  let a = atlasUV2(m, cell, uv);
  let c = textureSampleLevel(ndTex, linSamp, a, i32(m.vid), m.marchLod).a;
  if (gFill <= 0.0) { return c; }
  // Crown envelope: coverage at a coarse mip (IMP_ENV_MIP, default 2 above the march mip).
  let em = envMip(m);
  let cc = textureSampleLevel(ndTex, linSamp, a, i32(m.vid), em).a;
  let w = smoothstep(IMP_ENV_LO, IMP_ENV_HI, cc);
  return mix(c, 1.0 - (1.0 - gFill) * (1.0 - c), w);
}

fn marchFrame2(m0: Ctx, cell: vec2f, o: vec3f, d: vec3f, t0: f32, t1: f32,
               stepsIn: i32, bias: f32, frontOnly: bool, layered: bool) -> March {
  var m = m0;
  let f = frameDir2(cell, m.N);
  let br = frameBasis2(f); let r = br.r; let u = br.u;
  let s = 0.5 / m.R;
  let q0 = o - m.c;
  let A0 = vec3f(dot(q0, r) * s + 0.5, dot(q0, u) * s + 0.5, dot(q0, f) / m.R);
  let B0 = vec3f(dot(d, r) * s, dot(d, u) * s, dot(d, f) / m.R);
  // User 11-21 "needle on the outer": the atlas has only above-horizon views, so a camera ray
  // looking UP at the crown climbs through the frame's depth layers and smears every leaf texel
  // into a vertical needle. For primary rays scale the frame-vertical drift by IMP_VPAR, anchored
  // at the box entry t0 (entry point unchanged). Shadow rays keep the full march.
  // only for rays going UP in tree space (camera below the crown point: view under the atlas horizon)
  let up = smoothstep(0.0, 0.05, normalize(d).y);
  let vp = select(1.0, mix(1.0, IMP_VPAR, up), gPrimary);
  let B = vec3f(B0.x, B0.y * vp, B0.z);
  // anchor depth (R units, frame space) where the old and new ray agree: the tree centre plane, so the
  // crown outline stays where it was and only the in-depth smear is removed
  let ta = select(t0, (A0.z - IMP_VANCH) / max(-B0.z, 1e-6), B0.z < -1e-6);
  let A = A0 + (B0 - B) * ta;
  let SHELL = select(0.12, DBG_SHELL, gCrownFix); let LAYER = 0.12;
  let thick = select(0.0, SHELL, frontOnly && !layered);
  var steps = stepsIn;
  if (frontOnly) {
    let stepShell = select(SHELL, min(SHELL, IMP_STEP_SHELL), gPrimary && IMP_BARK_THIN);
    steps = clamp(i32(ceil(abs(B.z) * (t1 - t0) / (0.8 * stepShell))), 6, stepsIn);
  }
  let dt = (t1 - t0) / f32(steps);
  var tPrev = t0; var inside = false; var thr = m.thr; var nextLayerZ = -1e9;
  for (var i = 0u; i <= u32(steps); i = i + 1u) {
    let t = t0 + dt * f32(i);
    let S = A + B * t;
    let sol = solid2(m, cell, S, bias, thick);
    if (layered && inside && sol && S.z <= nextLayerZ) {
      thr = fract(thr + 0.6180339887);
      if (coverageAt2(m, cell, S.xy) > thr) { return March(true, t, S.xy); }
      nextLayerZ = S.z - LAYER;
      continue;
    }
    if (frontOnly && (inside || i == 0u)) {
      inside = sol;
      if (layered && sol && i == 0u) { nextLayerZ = S.z - LAYER; }
      tPrev = t;
      continue;
    }
    if (sol) {
      var lo = tPrev; var hi = t;
      if (i > 0u) {
        for (var k = 0u; k < 6u; k = k + 1u) {
          let mid = 0.5 * (lo + hi);
          if (solid2(m, cell, A + B * mid, bias, thick)) { hi = mid; } else { lo = mid; }
        }
      }
      let Sc = A + B * hi;
      if (coverageAt2(m, cell, Sc.xy) > thr) { return March(true, hi, Sc.xy); }
      if (!frontOnly) { return March(false, 0.0, vec2f(0.0)); }
      inside = true;
      nextLayerZ = Sc.z - LAYER;
    }
    tPrev = t;
  }
  return March(false, 0.0, vec2f(0.0));
}

fn pickFrame2(m: Ctx, v: vec3f, xi: f32) -> vec2f {
  let gp = hemiOctEncode2(v) * (m.N - 1.0);
  let base = min(floor(gp), vec2f(m.N - 2.0));
  let fr = gp - base;
  var c0: vec2f; var c1: vec2f; var c2: vec2f; var w: vec3f;
  if (fr.x + fr.y < 1.0) {
    c0 = base; c1 = base + vec2f(1.0, 0.0); c2 = base + vec2f(0.0, 1.0);
    w = vec3f(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    c0 = base + vec2f(1.0, 1.0); c1 = base + vec2f(1.0, 0.0); c2 = base + vec2f(0.0, 1.0);
    w = vec3f(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  w = w * w; w = w * w; w = w / max(w.x + w.y + w.z, 1e-8);
  if (DBG_PICK1) { if (w.x >= w.y && w.x >= w.z) { return c0; } if (w.y >= w.z) { return c1; } return c2; }
  if (xi < w.x) { return c0; }
  if (xi < w.x + w.y) { return c1; }
  return c2;
}

fn bandFade2(centre: f32, width: f32, d: f32) -> f32 {
  let x = clamp((centre + 0.5 * width - d) / max(width, 1e-3), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}
fn lodRand2(px: vec2u, frame: u32, tree: u32, channel: u32) -> f32 {
  var sd = hash2(px) ^ pcg(frame * 2654435761u + tree * 97u + channel);
  return rnd(&sd);
}

/** Primary or shadow march of one plant AABB. Returns hit t and frame uv; writes gImp* on a hit. */
fn marchPlant(instIx: u32, o: vec3f, d: vec3f, shadow: bool) -> March {
  let inst = instances[instIx];
  let pi = inst.mi.z;
  let pr = plants[pi];
  let vid = pr.data.x & 0xFFu;
  let info = imps[vid];
  let oo = (inst.wto * vec4f(o, 1.0)).xyz;
  let od = (inst.wto * vec4f(d, 0.0)).xyz;
  let inv = vec3f(invDir(od.x), invDir(od.y), invDir(od.z));
  let ta = (info.bmin.xyz - oo) * inv;
  let tb = (info.bmax.xyz - oo) * inv;
  let tmn = min(ta, tb); let tmx = max(ta, tb);
  let t0 = max(max(max(tmn.x, tmn.y), tmn.z), 0.0);
  let t1 = min(min(tmx.x, tmx.y), tmx.z);
  if (t0 >= t1) { return March(false, 0.0, vec2f(0.0)); }
  gFill = select(IMP_FILL, 0.0, (shadow && !IMP_FILL_SHADOW) || ((IMP_FILL_SKIP >> pi) & 1u) != 0u);
  var m = Ctx(vid, info.centerRadius.xyz, info.centerRadius.w,
    f32(info.imeta.x), f32(info.imeta.y), 0.0, 0.0, 0.0);
  // Frame count / resolution / mips come from meta; example grid 12, res 448, mips 5.
  let spread = g.camFwd.w;
  let texel = 2.0 * m.R / m.res;
  let hitPt = o + d * t0;
  let dist = length(hitPt - g.camPos.xyz);
  let footprint = select(dist * spread, gShadowFoot, shadow && gShadowFoot > 0.0);
  let lodExact = log2(max(footprint / texel, 1e-6));
  m.lod = clamp(lodExact - 0.75, 0.0, f32(info.imeta.z - 1u));
  m.marchLod = floor(m.lod + 0.5);
  // FX5: primary rays key their stochastic choices (coverage cutoff, frame pick) on a TREE-LOCAL
  // cell of about one pixel, not on the screen pixel. The game has no TAA to average SI's
  // per-pixel noise, so screen-keyed noise slid over every moving tree and its frame pick flipped
  // back and forth each frame (user: shading flicker while walking/flying). Object-keyed noise
  // moves with the tree; a cell only re-rolls when its march LOD steps. Shadow rays keep gPx (the
  // sun-map texel, which is static on its snapped grid).
  let cellM = texel * exp2(m.marchLod);
  let q = vec3i(floor((oo + od * t0) / cellM));
  let objPx = vec2u((bitcast<u32>(q.x) * 73856093u) ^ (bitcast<u32>(q.z) * 83492791u),
    (bitcast<u32>(q.y) * 19349663u) ^ (instIx * 2654435761u));
  let keyPx = select(objPx, gPx, shadow);
  var sd = hash2(keyPx) ^ pcg(g.iparams.z * 9781u + pi * 104729u);
  m.thr = mix(0.03, 0.97, rnd(&sd));
  // User 11-21 crown fix (medium/big only, small tree in IMP_FILL_SKIP untouched): thick front shell
  // (rays off the baked view angle no longer miss a 0.12 R slab) + fixed coverage cutoff.
  gCrownFix = ((IMP_FILL_SKIP >> pi) & 1u) == 0u;
  if (DBG_THR >= 0.0 && gCrownFix) { m.thr = DBG_THR; }
  if (DBG_LOD >= 0.0) { m.lod = DBG_LOD; m.marchLod = DBG_LOD; }
  gPrimary = !shadow;
  if (shadow) {
    let cellS = pickFrame2(m, normalize(od), lodRand2(gPx, g.iparams.z, pi, 4u));
    m.lod = clamp(lodExact - 1.0, 0.0, f32(info.imeta.z - 1u));
    m.marchLod = floor(m.lod + 0.5);
    let r = marchFrame2(m, cellS, oo, -od, -t1, -t0, 40, 0.0, true, true);
    if (r.hit) { let th = clamp(-r.t, t0, t1); return March(true, th, r.uv); }
    return March(false, 0.0, vec2f(0.0));
  }
  let cell = pickFrame2(m, -normalize(od), lodRand2(keyPx, g.iparams.z, pi, 3u));
  let r = marchFrame2(m, cell, oo, od, t0, t1, DBG_STEPS, 0.0, true, false);
  if (!r.hit) { return March(false, 0.0, vec2f(0.0)); }
  let auv = atlasUV2(m, cell, r.uv);
  // fill hit on a hole texel: shade it from the coarse (envelope) mip, which has leaf data there
  var sl = m.lod;
  if (gFill > 0.0 && textureSampleLevel(ndTex, linSamp, auv, i32(vid), m.lod).a <= 0.02) { sl = envMip(m); }
  let a = textureSampleLevel(albedoTex, linSamp, auv, i32(vid), sl);
  let nxy = textureSampleLevel(ndTex, linSamp, auv, i32(vid), sl).rg * 2.0 - 1.0;
  let vs = textureSampleLevel(visTex, linSamp, auv, i32(vid), select(max(m.lod - 1.0, 0.0), sl, sl != m.lod));
  gImpAlb = pack4x8unorm(a);
  gImpNormal = pack2x16snorm(octEncodeOct(nxy));
  gImpVis = pack4x8unorm(vs);
  return r;
}
fn octEncodeOct(e: vec2f) -> vec2f { // re-encode already-decoded oct normal (rchit verbatim)
  let v = octDec2(e);
  let s = abs(v.x) + abs(v.y) + abs(v.z);
  let n = v / max(s, 1e-8);
  return n.xz;
}
