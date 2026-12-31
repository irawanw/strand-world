// marchDemo.wgsl - demo march: 3 oak atlas variants, per-instance scale/tint/yaw, ground-ready.
// Concatenate common.wgsl FIRST. The march functions mirror impostorMarch.wgsl (flip, decode,
// SHELL=0.12, one coverage decision) but select the atlas by instance variant.
struct MCam { invViewProj: mat4x4f, width: f32, height: f32, tMax: f32, pad: f32 };
@group(0) @binding(0) var<uniform> mcam: MCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var alb0: texture_2d<f32>;
@group(0) @binding(4) var alb1: texture_2d<f32>;
@group(0) @binding(5) var alb2: texture_2d<f32>;
@group(0) @binding(6) var nd0: texture_2d<f32>;
@group(0) @binding(7) var nd1: texture_2d<f32>;
@group(0) @binding(8) var nd2: texture_2d<f32>;
@group(0) @binding(9) var linSamp: sampler;
@group(0) @binding(10) var<uniform> flags: vec4u;   // x=mode, y=rung, z=frame, w=skip id1
@group(0) @binding(12) var id0Tex: texture_2d<u32>;
@group(0) @binding(13) var id1Tex: texture_2d<u32>;
// per-instance: yaw, scale, variant, tint.rgb, pad (32B)
struct Inst { yaw: f32, scale: f32, variant: u32, pad: f32, tint: vec3f, pad2: f32 };
@group(0) @binding(14) var<storage, read> insts: array<Inst>;
struct Imp { center: vec3f, R: f32, grid: f32, res: f32, pad0: f32, pad1: f32 };
@group(0) @binding(15) var<storage, read> imps: array<Imp>;
@group(0) @binding(16) var groundTex: texture_2d<f32>;
@group(0) @binding(17) var coverTex: texture_2d<f32>;
@group(0) @binding(18) var tTex: texture_2d<f32>;   // X3: exact vis hit depth r32float
struct Miss { n: atomic<u32> };
@group(0) @binding(19) var<storage, read_write> missBuf: Miss;  // X3 gate: count compute-miss pixels
@group(0) @binding(20) var sunDepth: texture_depth_2d;
@group(0) @binding(21) var<uniform> sunVP: mat4x4f;
@group(0) @binding(22) var sunDepth2: texture_depth_2d; // 11-20 far cascade ±1000 m, 2048²
@group(0) @binding(23) var<uniform> sunVP2: mat4x4f;

struct Ctx { vid: u32, c: vec3f, R: f32, N: f32, res: f32, lod: f32, marchLod: f32, thr: f32 };
struct March { hit: bool, t: f32, uv: vec2f };

fn sampleND(v: u32, uv: vec2f, lod: f32) -> vec4f {
  if (v == 0u) { return textureSampleLevel(nd0, linSamp, uv, lod); }
  if (v == 1u) { return textureSampleLevel(nd1, linSamp, uv, lod); }
  return textureSampleLevel(nd2, linSamp, uv, lod);
}
fn sampleAlb(v: u32, uv: vec2f, lod: f32) -> vec4f {
  if (v == 0u) { return textureSampleLevel(alb0, linSamp, uv, lod); }
  if (v == 1u) { return textureSampleLevel(alb1, linSamp, uv, lod); }
  return textureSampleLevel(alb2, linSamp, uv, lod);
}
fn atlasUV(m: Ctx, cell: vec2f, uv: vec2f) -> vec2f {
  let pad = exp2(m.lod) * 0.5 / m.res;
  let u = clamp(uv.x, pad, 1.0 - pad);
  let v = clamp(uv.y, pad, 1.0 - pad);
  return vec2f((cell.x + u) / m.N, (m.N - 1.0 - cell.y + (1.0 - v)) / m.N);
}
fn inFrame(uv: vec2f) -> bool { return all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)); }
fn solid(m: Ctx, cell: vec2f, s: vec3f, bias: f32, thick: f32) -> bool {
  if (!inFrame(s.xy)) { return false; }
  let dz = sampleND(m.vid, atlasUV(m, cell, s.xy), m.marchLod).ba;
  let z = dz.x / max(dz.y, 0.02) * 2.1 - 1.05; // full-range depth atlas (bakel0 depthFull, 11-20)
  return dz.y > 0.02 && s.z <= z - bias && (thick <= 0.0 || s.z >= z - thick);
}
fn coverageAt(m: Ctx, cell: vec2f, uv: vec2f) -> f32 {
  if (!inFrame(uv)) { return 0.0; }
  return sampleND(m.vid, atlasUV(m, cell, uv), m.marchLod).a;
}
fn pickFrame(m: Ctx, v: vec3f, xi: f32) -> vec2f {
  let gp = hemiOctEncode(v) * (m.N - 1.0);
  let base = min(floor(gp), vec2f(m.N - 2.0));
  let fr = gp - base;
  var c0: vec2f; var c1: vec2f; var c2: vec2f; var w: vec3f;
  if (fr.x + fr.y < 1.0) { c0 = base; c1 = base + vec2f(1, 0); c2 = base + vec2f(0, 1); w = vec3f(1.0 - fr.x - fr.y, fr.x, fr.y); }
  else { c0 = base + vec2f(1, 1); c1 = base + vec2f(1, 0); c2 = base + vec2f(0, 1); w = vec3f(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x); }
  w = w * w; w = w * w; w = w / max(w.x + w.y + w.z, 1e-8);
  if (xi < w.x) { return c0; } if (xi < w.x + w.y) { return c1; } return c2;
}
fn marchFrame(m: Ctx, cell: vec2f, o: vec3f, d: vec3f, t0: f32, t1: f32, projPx: f32) -> March {
  let f = frameDir(cell, m.N);
  var r: vec3f; var u: vec3f; frameBasis(f, &r, &u);
  let s = 0.5 / (1.05 * m.R);  // bake ortho frustum is +/-1.05R, not +/-R (X2)
  let q0 = o - m.c;
  let A = vec3f(dot(q0, r) * s + 0.5, dot(q0, u) * s + 0.5, dot(q0, f) / m.R);
  let B = vec3f(dot(d, r) * s, dot(d, u) * s, dot(d, f) / m.R);
  // X4: adaptive step count from the box's projected pixel size (near = more steps, no bands).
  let steps = clamp(i32(ceil(abs(B.z) * (t1 - t0) / (0.8 * 0.12))), 6, 16);  // X3 fixed cap (X4 adaptive regressed)
  let dt = (t1 - t0) / f32(steps);
  // X5d: window >= one step so no thin depth slab can be skipped.
  let thick = max(2.0 / 255.0, abs(B.z) * dt * 1.5);
  var tPrev = t0;
  // If the camera ray STARTS inside the box (flying into a tree), the first sample is already
  // in the crown volume; treating it as 'inside' would skip the whole tree and cut it in half.
  var inside = t0 > 0.0;
  for (var i = 0; i <= steps; i++) {
    let t = t0 + dt * f32(i);
    let S = A + B * t;
    let sol = solid(m, cell, S, 0.0, thick);
    if ((i == 0 && t0 > 0.0) || inside) { inside = sol; tPrev = t; continue; }
    if (sol) {
      var lo = tPrev; var hi = t;
      for (var k = 0; k < 6; k++) {
        let mid = 0.5 * (lo + hi);
        if (solid(m, cell, A + B * mid, 0.0, thick)) { hi = mid; } else { lo = mid; }
      }
      let Sc = A + B * hi;
      if (coverageAt(m, cell, Sc.xy) > m.thr) { return March(true, hi, Sc.xy); }
      inside = true;
    }
    tPrev = t;
  }
  return March(false, 0.0, vec2f(0.0));
}


fn octDecode(e: vec2f) -> vec3f {
  var v = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (v.y < 0.0) {
    let p = (vec3f(1.0) - abs(vec3f(v.z, 0.0, v.x))) * vec3f(select(-1.0, 1.0, v.x >= 0.0), 0.0, select(-1.0, 1.0, v.z >= 0.0));
    v.x = p.x; v.z = p.z;
  }
  return normalize(v);
}

fn rotY(v: vec3f, a: f32) -> vec3f {
  let c = cos(a); let s = sin(a);
  return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

// CP1: sun-space shadow lookup. `cover` is the cover-map shadow factor [0,1], `shMin` the
// fully-shadowed brightness, `coverDark` how dark full cover is. The sun map is a camera-following
// ±100 m ortho; beyond it there is no shadow data, so fade the outer 20% to the cover map. This
// removes the moving hard edge the user saw before. Outside the map use cover entirely.
fn sunShadow(p: vec3f, cover: f32, shMin: f32, coverDark: f32) -> f32 {
  let coverS = mix(1.0, coverDark, cover);
  // 11-20 far cascade: real per-tree shadows to ±1000 m (2x2 PCF, ~1 m texels). Without it trees
  // past the 100 m near map lost their self-shadow and read lighter green -> a line moving with the
  // camera. Beyond 1 km fade to the cover map (by then fog is ~50 %).
  var farS = coverS;
  let c2 = sunVP2 * vec4f(p, 1.0);
  if (c2.w > 0.0) {
    let q2 = c2.xyz / c2.w;
    let e2 = max(abs(q2.x), abs(q2.y));
    if (q2.z >= 0.0 && q2.z <= 1.0 && e2 <= 1.0) {
      let t2 = vec2f(q2.x * 0.5 + 0.5, 0.5 - 0.5 * q2.y) * 2048.0 - 0.5;
      let b2 = vec2i(floor(t2)); let fr = fract(t2);
      var lit = vec4f(0.0);
      for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let dd = textureLoad(sunDepth2, clamp(b2 + o, vec2i(0), vec2i(2047)), 0);
        lit[k] = select(0.0, 1.0, q2.z - 2.5e-4 <= dd); // ~1 m bias over the 4 km depth range
      }
      let l = mix(mix(lit.x, lit.y, fr.x), mix(lit.z, lit.w, fr.x), fr.y);
      farS = mix(mix(shMin, 1.0, l), coverS, smoothstep(0.8, 1.0, e2));
    }
  }
  let c = sunVP * vec4f(p, 1.0);
  if (c.w <= 0.0) { return farS; }
  let q = c.xyz / c.w;
  let edge = max(abs(q.x), abs(q.y));
  if (q.z < 0.0 || q.z > 1.0 || edge > 1.0) { return farS; }
  let uv = vec2f(q.x * 0.5 + 0.5, 0.5 - 0.5 * q.y);
  let d = textureLoad(sunDepth, vec2i(uv * vec2f(1024.0, 1024.0)), 0);
  let sunS = select(shMin, 1.0, q.z - 0.0015 <= d); // CP1: WebGPU ortho near=0
  return mix(sunS, farS, smoothstep(0.8, 1.0, edge));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (f32(gid.x) >= mcam.width || f32(gid.y) >= mcam.height) { return; }
  let xy = vec2i(gid.xy);
  let ndc = vec2f((f32(gid.x) + 0.5) / mcam.width * 2.0 - 1.0, 1.0 - (f32(gid.y) + 0.5) / mcam.height * 2.0);
  let pN = mcam.invViewProj * vec4f(ndc, 0.0, 1.0);
  let pF = mcam.invViewProj * vec4f(ndc, 1.0, 1.0);
  let o = pN.xyz / pN.w;
  let d = normalize(pF.xyz / pF.w - o);
  // SHV1e: side-cam GROUND receiver probe (dbgsun=6). Runs BEFORE the no-box early return.
  if ((u32(mcam.pad) & 4096u) != 0u) {
    if (d.y >= -0.001) { textureStore(outTex, xy, vec4f(0.0, 1.0, 0.0, 1.0)); return; }
    let tg6 = -o.y / d.y;
    if (tg6 <= 0.0) { textureStore(outTex, xy, vec4f(0.0, 1.0, 0.0, 1.0)); return; }
    let gp6 = o + d * tg6;
    let c6 = sunVP * vec4f(gp6, 1.0);
    let q6 = c6.xyz / c6.w;
    let uv6 = vec2f(q6.x * 0.5 + 0.5, 0.5 - 0.5 * q6.y);
    let si6 = clamp(vec2i(uv6 * vec2f(1024.0, 1024.0)), vec2i(0), vec2i(1023));
    let sd6 = textureLoad(sunDepth, si6, 0);
    let sh6 = select(0.0, 1.0, q6.z - 0.0015 > sd6);
    let inrange = select(0.0, 1.0, q6.z >= 0.0 && q6.z <= 1.0 && abs(q6.x) <= 1.0 && abs(q6.y) <= 1.0);
    textureStore(outTex, xy, vec4f(q6.z, sd6, sh6, inrange)); return;
  }
  // Sky gradient + sun disc (playbook D4).
  let sun = normalize(vec3f(0.4, 0.8, -0.45));
  let h = max(d.y, 0.0);
  var tOut = 60000.0; // TAA: hit distance in alpha (SmartImposter depthImg), sky = MAX_DIST
  var col = mix(vec3f(0.62, 0.72, 0.82), vec3f(0.18, 0.36, 0.68), pow(h, 0.5));
  let sd = max(dot(d, sun), 0.0);
  col += vec3f(1.0, 0.86, 0.6) * pow(sd, 256.0) * 2.0;
  // Ground: analytical flat plane at y=0, game albedo repeated every 4 m, distance haze.
  if (d.y < -0.001) {
    let tg = -o.y / d.y;
    if (tg > 0.0) {
      tOut = tg;
      let gp = o + d * tg;
      let guv = fract(gp.xz * 0.25);
      let g = textureSampleLevel(groundTex, linSamp, guv, 0.0).rgb * vec3f(0.55, 1.25, 0.5);
      var lit = g * (0.55 + 0.45 * max(sun.y, 0.0));
      let cuv = clamp((gp.xz + 2000.0) / 4000.0, vec2f(0.0), vec2f(1.0));
      let cover = textureSampleLevel(coverTex, linSamp, cuv, 0.0).r;
      if ((u32(mcam.pad) & 2u) != 0u) {
        lit *= mix(1.0, 0.35, cover); // ?shv0=1 fallback
      } else {
        lit *= sunShadow(gp + vec3f(0.0, 0.02, 0.0), cover, 0.25, 0.35);
      }
      let fog = 1.0 - exp(-tg * 0.0009);
      col = mix(lit, vec3f(0.62, 0.72, 0.82), fog);
    }
  }
  var bi = textureLoad(id0Tex, xy, 0).x;
  if (bi == 0xffffffffu && flags.w == 0u) { bi = textureLoad(id1Tex, xy, 0).x; }
  if (bi == 0xffffffffu) {
    // SI0 harness debug: no-box pixels (sky AND ground) get the exact debug sky colour, so
    // treestats.py's sky mask removes them and only real tree hits remain in the tree mask.
    let padSky = u32(mcam.pad);
    if ((padSky & 12288u) != 0u) { // debug 2 (8192) or 3 (16384)
      textureStore(outTex, xy, vec4f(89.0 / 255.0, 115.0 / 255.0, 153.0 / 255.0, 1.0)); return;
    }
    textureStore(outTex, xy, vec4f(col, tOut)); return;
  }

  let b = boxes[bi];
  let ins = insts[bi];
  let ip = imps[ins.variant];
  let centre = (b.bmin + b.bmax) * 0.5;
  let scale = ins.scale;
  // Object-space ray: undo yaw, centre and per-tree scale (t is unchanged in world metres).
  let oo = rotY((o - centre) / scale, -ins.yaw);
  let dd = rotY(d / scale, -ins.yaw);
  let inv = 1.0 / dd;
  let E = 1.05 * ip.R;
  let ta = (vec3f(-E) - oo) * inv; let tb = (vec3f(E) - oo) * inv;
  let tmn = min(ta, tb); let tmx = max(ta, tb);
  let t0 = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
  let t1 = min(min(tmx.x, tmx.y), min(tmx.z, mcam.tMax));

  // §5.9A: m.c = 0 — the box centre and the atlas frame centre are the SAME point.
  var m = Ctx(ins.variant, vec3f(0.0), ip.R, ip.grid, ip.res, 0.0, 0.0, 0.35);
  let dist = length(o - centre);
  let lod = clamp(log2(max(0.415 * dist / m.R, 1.0)), 0.0, 2.0);
  m.lod = select(lod, 0.0, (u32(mcam.pad) & 16u) != 0u); m.marchLod = m.lod; // FIX12: working lod0
  let cellN = min(floor(hemiOctEncode(-normalize(dd)) * (m.N - 1.0) + 0.5), vec2f(m.N - 1.0));
  var seed = hash2(gid.xy + vec2u(flags.z * 7919u));
  let stochastic = flags.y == 6u;
  let cell = select(cellN, pickFrame(m, -normalize(dd), rnd01(&seed)), stochastic);
  let half = 0.5 * length(b.bmax - b.bmin);
  let m11 = 1.0 / max(mcam.invViewProj[1][1], 1e-6);
  let projPx = half / max(dist, 0.1) * mcam.height * m11;

  // X3: deterministic mode uses EXACTLY the vis-pass settings (nearest cell, thr 0.35, 16 steps)
  // so the compute march hits where the vis raster pass hit. Stochastic mode keeps D7 AA.
  var hit = March(false, 0.0, vec2f(0.0));
  var useCell = cell;
  // SI0 harness debug 2/3 (opt-in pad bits 8192/16384): carry the hit's normal/albedo out
  // of this block. Default renders never read these, so the shipped plate is unchanged.
  var dbgN = vec3f(0.0);
  var dbgAlb = vec3f(0.0);
  if (stochastic) { m.thr = mix(0.03, 0.70, rnd01(&seed)); }
  if (t0 < t1) {
    hit = marchFrame(m, cell, oo, dd, t0, t1, projPx);
  }
  // Hole safety: if compute missed on a valid id, the vis pass still hit — use its exact depth
  // and shade the nearest frame at that hit point rather than leaving a sky hole.
  if (!hit.hit) { atomicAdd(&missBuf.n, 1u); }
  if (!hit.hit) {
    let vt = textureLoad(tTex, xy, 0).r;
    if (vt > 0.0) {
      let hp = o + d * vt;
      let ho = rotY((hp - centre) / scale, -ins.yaw);
      let f = frameDir(cellN, m.N);
      var r: vec3f; var u: vec3f; frameBasis(f, &r, &u);
      let ss = 0.5 / (1.05 * m.R);
      hit = March(true, vt, vec2f(dot(ho, r) * ss + 0.5, dot(ho, u) * ss + 0.5));
      useCell = cellN;
    }
  }
  if (hit.hit) {
    let auv = atlasUV(m, useCell, hit.uv);
    let nd = sampleND(m.vid, auv, m.marchLod);
    // B2: albedo and oct normal are stored PREMULTIPLIED by MSAA coverage. At high mips (distance)
    // coverage drops, so using them raw darkens both -> the far-forest band. Un-premultiply first.
    let albS = sampleAlb(m.vid, auv, m.marchLod);  // a = Toksvig spread L (FIX11)
    let covN = max(nd.a, 0.08);                    // nd.a stays coverage (normal unpremultiply)
    let cov = max(albS.a, 0.08);                   // FIX11b: albedo alpha is coverage again
    let alb = albS.rgb / cov * ins.tint;
    let nLocal = octDecode(nd.rg / covN * 2.0 - 1.0);
    let n = normalize(rotY(nLocal, ins.yaw));
    dbgN = n; dbgAlb = alb;
    let skyAmb = vec3f(0.36, 0.46, 0.62);
    let sunCol = vec3f(1.15, 1.02, 0.82);
    // §5.10 step 4: use the ALBEDO atlas's own coverage for unpremultiply. The ND atlas's
    // coverage-max mips inflate alpha at distance; dividing albedo by that darkens far trees.
    // §5.9C: wrap diffuse (distance-independent) instead of the LOD ambient hack.
    let wrapD = clamp((dot(n, sun) + 0.5) / 1.5, 0.0, 1.0);
    let ndl = wrapD; // FIX14: no Toksvig (FIX10 shading)
    let back = max(-dot(n, sun), 0.0);
    let hp = o + d * hit.t;
    let huv = clamp((hp.xz + 2000.0) / 4000.0, vec2f(0.0), vec2f(1.0));
    let hcover = select(textureSampleLevel(coverTex, linSamp, huv, 0.0).r, 0.0, (u32(mcam.pad) & 1u) != 0u);
    // §5.9B: smooth height AO — the old hard plane made a straight dark band across all
    // trees that slid with the camera. Ground y=0 in the demo.
    let hFrac = clamp((hp.y - 0.0) / (1.8 * ip.R * scale), 0.0, 1.0);
    let ao = mix(1.0, mix(0.6, 1.0, smoothstep(0.0, 0.9, hFrac)), hcover);
    col = (alb * (skyAmb * (0.55 + 0.45 * max(n.y, 0.0)) + sunCol * ndl) + alb * sunCol * 0.25 * back) * ao;
    let hcover2 = textureSampleLevel(coverTex, linSamp, huv, 0.0).r;
    if ((u32(mcam.pad) & 2u) != 0u) {
      col *= mix(1.0, 0.7, hcover2);
    } else {
      // coverDark 0.4545 makes mix(0.45,1.0,coverS) match mix(1.0,0.7,hcover2) at full cover.
      col *= mix(0.45, 1.0, sunShadow(hp + n * 0.02, hcover2, 0.25, 0.4545));
    }
    // FIX13: same aerial perspective as the ground (marchDemo.wgsl:171-172). Without this the
    // far tree strip stays dark against fogged ground/sky -> a sliding horizontal band.
    let fogT = 1.0 - exp(-hit.t * 0.0009);
    col = mix(col, vec3f(0.62, 0.72, 0.82), fogT);
  }
  if ((u32(mcam.pad) & 4u) != 0u) { let m = select(0.0, 1.0, hit.hit); textureStore(outTex, xy, vec4f(vec3f(m), 1.0)); return; }
  let pad = u32(mcam.pad);
  if ((pad & 3584u) != 0u) {
    // CP1 debug: reconstruct a ground point from this pixel's ray, project into sun space.
    var gp2 = vec3f(0.0);
    if (d.y < -0.001) { let tg2 = -o.y / d.y; gp2 = o + d * tg2; } else { gp2 = o + d * 100.0; }
    let c2 = sunVP * vec4f(gp2, 1.0);
    let q2 = c2.xyz / c2.w;
    let suv = vec2f(q2.x * 0.5 + 0.5, 0.5 - 0.5 * q2.y);
    let si = vec2i(suv * vec2f(1024.0, 1024.0));
    if ((pad & 128u) != 0u) { textureStore(outTex, xy, vec4f(suv, 0.0, 1.0)); return; }
    let sd = textureLoad(sunDepth, si, 0);
    if ((pad & 64u) != 0u) { textureStore(outTex, xy, vec4f(vec3f(sd), 1.0)); return; }
    if ((pad & 256u) != 0u) {
      let sgn = select(0.0, 1.0, q2.z - 0.0015 > sd);
      textureStore(outTex, xy, vec4f(vec3f(q2.z, sd, sgn), 1.0)); return;
    }
    // SHV1e IDENTITY TEST (?sunview=1): main cam == sun ortho cam. For each pixel project the
    // RECEIVER world hit through sunVP and compare its depth to the stored sun map at the SAME
    // UV. A real crown hit is the nearest surface along the sun ray, so recv == stored (green);
    // ground under a crown has recv > stored (red); clearing ground has recv < clear 1.0 (blue).
    var rp = o + d * 100.0;
    var hasR = false;
    if (hit.hit) { rp = o + d * hit.t; hasR = true; }
    else if (d.y < -0.001) { let tg2 = -o.y / d.y; if (tg2 > 0.0) { rp = o + d * tg2; hasR = true; } }
    if (!hasR) { textureStore(outTex, xy, vec4f(0.0, 0.0, 0.0, 1.0)); return; }
    let cr = sunVP * vec4f(rp, 1.0);
    let qr = cr.xyz / cr.w;
    let ruv = vec2f(qr.x * 0.5 + 0.5, 0.5 - 0.5 * qr.y);
    let rsi = clamp(vec2i(ruv * vec2f(1024.0, 1024.0)), vec2i(0), vec2i(1023));
    let recv = qr.z;
    let stored = textureLoad(sunDepth, rsi, 0);
    let diff = recv - stored;
    if ((pad & 2048u) != 0u) { textureStore(outTex, xy, vec4f(recv, stored, diff, 1.0)); return; }
    var c3 = vec3f(0.0, 1.0, 0.0);
    if (diff > 0.001) { c3 = vec3f(1.0, 0.0, 0.0); }
    else if (diff < -0.001) { c3 = vec3f(0.0, 0.0, 1.0); }
    textureStore(outTex, xy, vec4f(c3, 1.0)); return;
  }
  // SI debug numbering (harness only, pad bits 8192 = 2 / 16384 = 3). Debug output skips
  // the tonemap: sky is exactly (89,115,153) so treestats.py's mask matches SI's.
  let padDbg = u32(mcam.pad);
  if ((padDbg & 8192u) != 0u) {
    if (!hit.hit) { textureStore(outTex, xy, vec4f(89.0 / 255.0, 115.0 / 255.0, 153.0 / 255.0, 1.0)); return; }
    textureStore(outTex, xy, vec4f(dbgN * 0.5 + 0.5, 1.0)); return;
  }
  if ((padDbg & 16384u) != 0u) {
    if (!hit.hit) { textureStore(outTex, xy, vec4f(89.0 / 255.0, 115.0 / 255.0, 153.0 / 255.0, 1.0)); return; }
    textureStore(outTex, xy, vec4f(sqrt(max(dbgAlb, vec3f(0.0))) * 1.4, 1.0)); return;
  }
  textureStore(outTex, xy, vec4f(col, select(tOut, hit.t, hit.hit)));
}
