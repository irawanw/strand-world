// impostorMarch.wgsl - R2 faithful port of SmartImposter impostor.rint (PR1), line-by-line.
// Concatenate common.wgsl FIRST (hemiOctEncode/Decode, frameDir, frameBasis, pcg/hash2/rnd01).
// ONE variant atlas bound as 2D textures (rungs a-c, single tree). Names match the reference.

struct MCam {
  invViewProj: mat4x4f,
  width: f32, height: f32, tMax: f32, pad: f32,
};
@group(0) @binding(0) var<uniform> mcam: MCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var albedoTex: texture_2d<f32>;
@group(0) @binding(4) var ndTex: texture_2d<f32>;      // raw bakeND: .rg=oct normal, .b=depth, .a=coverage
@group(0) @binding(5) var linSamp: sampler;

struct Imp { center: vec3f, R: f32, grid: f32, res: f32 };
@group(0) @binding(6) var<uniform> imp: Imp;
@group(0) @binding(7) var<uniform> flags: vec4u;       // x: 2=fixed cell; y: sub-rung (1=b0,2=b1,3=b2,4=b)
@group(0) @binding(8) var<storage, read_write> dbgOut: array<vec4f, 12>;
// Integration mode (flags.x == 1): march on the raster front ids instead of box[0].
@group(0) @binding(9) var id0Tex: texture_2d<u32>;
@group(0) @binding(10) var id1Tex: texture_2d<u32>;
// D4 toggles bitmask: 1 mip0, 2 thr0.5, 4 depth-sign, 8 uv-no-flip, 16 uv+half-texel.
@group(0) @binding(11) var<uniform> tog: vec4u;

struct Ctx { vid: u32, c: vec3f, R: f32, N: f32, res: f32, lod: f32, marchLod: f32, thr: f32 };
struct March { hit: bool, t: f32, uv: vec2f };

fn atlasUV(m: Ctx, cell: vec2f, uv: vec2f) -> vec2f {
  let pad = exp2(m.lod) * 0.5 / m.res;
  var u = clamp(uv.x, pad, 1.0 - pad);
  var v = clamp(uv.y, pad, 1.0 - pad);
  if ((tog.x & 16u) != 0u) { u = u + 0.5 / m.res; v = v + 0.5 / m.res; }
  // The bake writes GL rows bottom-up then atlasPng() flips them, so a bake frame (gx,gy)
  // lives at PNG cell row (N-1-gy) and PNG row 0 maps to WebGPU v=0 (the image top).
  // Frame uv.y grows UPWARD while PNG rows grow downward: flip both the cell row and uv.y.
  // Without this the tree renders upside down (trunk at the top).
  if ((tog.x & 8u) != 0u) { return vec2f((cell.x + u) / m.N, (cell.y + v) / m.N); }
  return vec2f((cell.x + u) / m.N, (m.N - 1.0 - cell.y + (1.0 - v)) / m.N);
}
fn inFrame(uv: vec2f) -> bool { return all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)); }
fn solid(m: Ctx, cell: vec2f, s: vec3f, bias: f32, thick: f32) -> bool {
  if (!inFrame(s.xy)) { return false; }
  // Our bake stores raw frame-z clamped to [0,1] and PREMULTIPLIED by coverage (8-bit PNG).
  // Un-premultiply to recover z; do NOT apply the reference's *2-1 (that atlas is repacked).
  let dz = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, s.xy), m.marchLod).ba;
  var z = dz.x / max(dz.y, 0.02);
  if ((tog.x & 4u) != 0u) { z = 2.0 * z - 1.0; }
  return dz.y > 0.02 && s.z <= z - bias && (thick <= 0.0 || s.z >= z - thick);
}
fn coverageAt(m: Ctx, cell: vec2f, uv: vec2f) -> f32 {
  if (!inFrame(uv)) { return 0.0; }
  return textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, uv), m.marchLod).a;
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

// X4: return the three hemi-oct frame cells and their bilinear weights (for 3-frame blend).
fn frameTri(m: Ctx, v: vec3f, c0: ptr<function, vec2f>, c1: ptr<function, vec2f>,
            c2: ptr<function, vec2f>, w: ptr<function, vec3f>) {
  let gp = hemiOctEncode(v) * (m.N - 1.0);
  let base = min(floor(gp), vec2f(m.N - 2.0));
  let fr = gp - base;
  if (fr.x + fr.y < 1.0) {
    *c0 = base; *c1 = base + vec2f(1.0, 0.0); *c2 = base + vec2f(0.0, 1.0);
    *w = vec3f(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    *c0 = base + vec2f(1.0, 1.0); *c1 = base + vec2f(1.0, 0.0); *c2 = base + vec2f(0.0, 1.0);
    *w = vec3f(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  *w = (*w) * (*w); *w = (*w) * (*w); *w = (*w) / max((*w).x + (*w).y + (*w).z, 1e-8);
}

// Direct port of impostor.rint:marchFrame (primary ray, frontOnly, non-layered).
fn marchFrame(m: Ctx, cell: vec2f, o: vec3f, d: vec3f, t0: f32, t1: f32, stepsIn: i32) -> March {
  let f = frameDir(cell, m.N);
  var r: vec3f; var u: vec3f; frameBasis(f, &r, &u);
  let s = 0.5 / (1.05 * m.R);  // bake ortho frustum is +/-1.05R, not +/-R (X2)
  let q0 = o - m.c;
  let A = vec3f(dot(q0, r) * s + 0.5, dot(q0, u) * s + 0.5, dot(q0, f) / m.R);
  let B = vec3f(dot(d, r) * s, dot(d, u) * s, dot(d, f) / m.R);
  let SHELL = 0.12;
  let depthSpan = abs(B.z) * (t1 - t0);
  let steps = clamp(i32(ceil(depthSpan / (0.8 * SHELL))), 6, stepsIn);
  let dt = (t1 - t0) / f32(steps);
  // X5d: window >= one step so no thin depth slab can be skipped.
  let thick = max(2.0 / 255.0, abs(B.z) * dt * 1.5);
  let nSteps = select(steps, 64, (tog.x & 32u) != 0u);
  var tPrev = t0;
  var inside = false;
  let dt2 = (t1 - t0) / f32(nSteps);
  for (var i = 0; i <= nSteps; i++) {
    let t = t0 + dt2 * f32(i);
    let S = A + B * t;
    let sol = solid(m, cell, S, 0.0, thick);
    if (i == 0 || inside) { inside = sol; tPrev = t; continue; }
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

// X5: mask mode (flags.x==3) writes a 0/1 silhouette for IoU against the L0 mesh.
fn maskOr(c: vec3f, hit: bool) -> vec3f {
  if (flags.x == 3u) { return vec3f(select(0.0, 1.0, hit)); }
  return c;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (f32(gid.x) >= mcam.width || f32(gid.y) >= mcam.height) { return; }
  let xy = vec2i(gid.xy);
  let ndc = vec2f((f32(gid.x)+0.5)/mcam.width*2.0-1.0, 1.0-(f32(gid.y)+0.5)/mcam.height*2.0);
  let pN = mcam.invViewProj * vec4f(ndc, 0.0, 1.0);
  let pF = mcam.invViewProj * vec4f(ndc, 1.0, 1.0);
  let o = pN.xyz / pN.w;
  let d = normalize(pF.xyz / pF.w - o);

  // Single-sample lab: a low fixed threshold keeps the leaf-level partial coverage that the
  // reference recovers with 4x MSAA. Rung c/d randomise thr per frame (reference mix(0.03,0.97)).
  var seed = hash2(gid.xy + vec2u(flags.z * 7919u));
  let stochastic = flags.y >= 5u;
  let xi = select(0.5, rnd01(&seed), stochastic);
  var m = Ctx(0u, imp.center, imp.R, imp.grid, imp.res, 0.0, 0.0,
              select(0.05, mix(0.03, 0.97, rnd01(&seed)), stochastic));
  if ((tog.x & 2u) != 0u) { m.thr = 0.5; }
  if ((tog.x & 128u) != 0u) { m.thr = 0.35; } // R3b: deterministic shadow threshold
  // Sky gradient + sun, and a ground plane, so the fly-over never shows a flat blue void.
  let sun = normalize(vec3f(0.4, 0.8, -0.45));
  var col = mix(vec3f(0.62, 0.72, 0.82), vec3f(0.2, 0.4, 0.72), pow(max(d.y, 0.0), 0.5));
  col += vec3f(1.0, 0.85, 0.6) * pow(max(dot(d, sun), 0.0), 256.0);
  if (d.y < -0.001) {
    let tg = -o.y / d.y;
    if (tg > 0.0) {
      let gp = o + d * tg;
      let gn = fract(gp.xz * 0.25);
      let g = vec3f(0.10, 0.22, 0.06) + vec3f(0.04, 0.07, 0.02) * fract(sin(dot(floor(gp.xz), vec2f(12.9898, 78.233))) * 43758.5453);
      let lit = g * (0.6 + 0.4 * max(sun.y, 0.0));
      col = mix(lit, vec3f(0.62, 0.72, 0.82), 1.0 - exp(-tg * 0.0012));
    }
  }
  // Isolated rung: box[0]. Integration: front id from the raster peels (id0 then id1).
  var bi = 0u;
  if (flags.x == 1u) {
    bi = textureLoad(id0Tex, xy, 0).x;
    // Skip the id1 fallback: a box larger than the crown would show a straight-edged wedge
    // of the next tree through the gap. Missed pixels stay sky (no artificial cut lines).
    if (bi == 0xffffffffu && flags.w == 0u) { bi = textureLoad(id1Tex, xy, 0).x; }
  }
  if (bi == 0xffffffffu) {
    textureStore(outTex, xy, vec4f(maskOr(col, false), 1.0)); return;
  }
  let b = boxes[bi];
  let scale = (b.bmax.x - b.bmin.x) / (2.0 * imp.R);
  // X5i: ONE source of truth for the frame centre — the bake meta centre. UV and depth
  // are measured from imp.center in object space, exactly as bakePackAtlas framed every cell.
  let oo = o / scale;
  let dd = d / scale;
  m.c = imp.center / scale;
  let qb = oo - m.c;
  let inv = 1.0 / dd;
  let E = 1.05 * imp.R;
  let ta = (vec3f(-E) - qb) * inv; let tb = (vec3f(E) - qb) * inv;
  let tmn = min(ta, tb); let tmx = max(ta, tb);
  let t0 = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
  let t1 = min(min(tmx.x, tmx.y), min(tmx.z, mcam.tMax));

  // Rung b: nearest frame (Bug 4). Rung c/d: stochastic pickFrame (reference impostor.rint).
  let cell = select(min(floor(hemiOctEncode(-normalize(dd)) * (m.N - 1.0) + 0.5), vec2f(m.N - 1.0)),
                    pickFrame(m, -normalize(dd), xi), stochastic);
  let fdir = frameDir(cell, m.N);
  var rr: vec3f; var uu: vec3f; frameBasis(fdir, &rr, &uu);
  let s = 0.5 / (1.05 * m.R);  // bake ortho frustum is +/-1.05R, not +/-R (X2)
  let q0 = oo - m.c;
  let A = vec3f(dot(q0, rr) * s + 0.5, dot(q0, uu) * s + 0.5, dot(q0, fdir) / m.R);
  let B = vec3f(dot(dd, rr) * s, dot(dd, uu) * s, dot(dd, fdir) / m.R);
  let S0 = A + B * t0;
  // Distance LOD: a 320 px cell covers a tree of diameter 2R. Cap at 2 because mip 3/4 is a
  // blob with no tree shape left — that is what made the far cards look wrong at the horizon.
  let dist = length(o - imp.center);
  let lod = clamp(log2(max(0.415 * dist / m.R, 1.0)), 0.0, 2.0);
  m.lod = lod; m.marchLod = lod;
  if ((tog.x & 1u) != 0u) { m.lod = 0.0; m.marchLod = 0.0; }
  let ndS = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, S0.xy), m.marchLod).ba;
  let steps = clamp(i32(ceil(abs(B.z) * (t1 - t0) / (0.8 * 0.12))), 6, 24);

  // Compute the full march once; sub-rungs only change how the result is COLOURED so the
  // centre-pixel debug numbers always reflect the real march (playbook §5.5).
  var res = March(false, 0.0, vec2f(0.0));
  if (t0 < t1) { res = marchFrame(m, cell, oo, dd, t0, t1, 24); }

  let rung = flags.y; // 1=b0 box test, 2=b1 frame uv, 3=b2 depth, 4/0=full march
  if (rung == 1u) {
    col = select(vec3f(0.35, 0.5, 0.75), vec3f(1.0, 0.0, 0.0), t0 < t1);
  } else if (rung == 2u) {
    if (t0 < t1) { col = vec3f(S0.xy, 0.0); }
  } else if (rung == 3u) {
    if (t0 < t1) { col = vec3f(ndS.x); }
  } else if (res.hit) {
    col = textureSampleLevel(albedoTex, linSamp, atlasUV(m, cell, res.uv), m.marchLod).rgb;
    // X5l: bisect the dark ring. flags.w = 1 albedo (default), 2 coverage, 3 oct normal, 4 depth.
    if (flags.w == 2u) { let a = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, res.uv), m.marchLod).a;
      col = vec3f(a, a, a); }
    else if (flags.w == 3u) { let nd = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, res.uv), m.marchLod).rg;
      col = vec3f(nd, 0.0); }
    else if (flags.w == 4u) { let z = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, res.uv), m.marchLod).b;
      col = vec3f(z, z, z); }
  }

  if (gid.x == u32(mcam.width) / 2u && gid.y == u32(mcam.height) / 2u) {
    dbgOut[0] = vec4f(o, t0);
    dbgOut[1] = vec4f(dd, t1);
    dbgOut[2] = vec4f(A, f32(steps));
    dbgOut[3] = vec4f(ndS.x, ndS.y, select(0.0, 1.0, res.hit), res.t);
    dbgOut[4] = vec4f(f32(rung), select(0.0, 1.0, t0 < t1), col.r, col.g);
    dbgOut[5] = vec4f(col.b, select(0.0, 1.0, res.hit), ndS.x, ndS.y);
    // X5h: the march's own frame geometry at the centre pixel (compare with bake camera).
    dbgOut[6] = vec4f(fdir, 0.0);
    dbgOut[7] = vec4f(rr, 0.0);
    dbgOut[8] = vec4f(uu, 0.0);
    dbgOut[9] = vec4f(m.c, 0.0);
    dbgOut[10] = vec4f(s, E, cell.x, cell.y);
  }
  // X4: 3-frame blend — march the three weighted frames and sum w_i*hit_i for soft coverage.
  if ((tog.x & 64u) != 0u) {
    var c0: vec2f; var c1: vec2f; var c2: vec2f; var bw: vec3f;
    frameTri(m, -normalize(dd), &c0, &c1, &c2, &bw);
    let h0 = marchFrame(m, c0, oo, dd, t0, t1, 24).hit;
    let h1 = marchFrame(m, c1, oo, dd, t0, t1, 24).hit;
    let h2 = marchFrame(m, c2, oo, dd, t0, t1, 24).hit;
    let cov = bw.x * select(0.0, 1.0, h0) + bw.y * select(0.0, 1.0, h1) + bw.z * select(0.0, 1.0, h2);
    textureStore(outTex, xy, vec4f(vec3f(cov), 1.0)); return;
  }
  if ((tog.x & 128u) != 0u) {
    let a = textureSampleLevel(ndTex, linSamp, atlasUV(m, cell, res.uv), m.marchLod).a;
    textureStore(outTex, xy, vec4f(vec3f(a), 1.0)); return;
  }
  textureStore(outTex, xy, vec4f(maskOr(col, res.hit), 1.0));
}
