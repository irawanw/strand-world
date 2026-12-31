// visMarch.wgsl - X3: one raster pass that MARCHES each tree in the fragment shader and writes
// the exact hit depth to the z-buffer. No ellipsoid, no K-limit: any number of overlapping trees
// resolves correctly. Concatenate common.wgsl FIRST (hemiOct/frameDir/frameBasis/hash/rnd).
struct VisCam {
  viewProj: mat4x4f,
  origin: vec3f, projScale: f32,   // projScale = H * viewProj[1][1], for adaptive steps
};
@group(0) @binding(0) var<uniform> vc: VisCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var<storage, read> insts: array<Inst>;
@group(0) @binding(3) var<storage, read> imps: array<Imp>;
@group(0) @binding(4) var alb0: texture_2d<f32>;
@group(0) @binding(5) var alb1: texture_2d<f32>;
@group(0) @binding(6) var alb2: texture_2d<f32>;
@group(0) @binding(7) var nd0: texture_2d<f32>;
@group(0) @binding(8) var nd1: texture_2d<f32>;
@group(0) @binding(9) var nd2: texture_2d<f32>;
@group(0) @binding(10) var vsamp: sampler;

struct Inst { yaw: f32, scale: f32, variant: u32, pad: f32, tint: vec3f, pad2: f32 };
struct Imp { center: vec3f, R: f32, grid: f32, res: f32, pad0: f32, pad1: f32 };
struct Ctx { vid: u32, c: vec3f, R: f32, N: f32, res: f32, lod: f32, marchLod: f32, thr: f32 };
struct March { hit: bool, t: f32, uv: vec2f };

fn sampleND(v: u32, uv: vec2f, lod: f32) -> vec4f {
  if (v == 0u) { return textureSampleLevel(nd0, vsamp, uv, lod); }
  if (v == 1u) { return textureSampleLevel(nd1, vsamp, uv, lod); }
  return textureSampleLevel(nd2, vsamp, uv, lod);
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
  if (fr.x + fr.y < 1.0) { c0 = base; c1 = base + vec2f(1, 0); c2 = base + vec2f(0, 1); w = vec3f(1.0-fr.x-fr.y, fr.x, fr.y); }
  else { c0 = base + vec2f(1, 1); c1 = base + vec2f(1, 0); c2 = base + vec2f(0, 1); w = vec3f(fr.x+fr.y-1.0, 1.0-fr.y, 1.0-fr.x); }
  w = w*w; w = w*w; w = w / max(w.x+w.y+w.z, 1e-8);
  if (xi < w.x) { return c0; } if (xi < w.x+w.y) { return c1; } return c2;
}
fn marchFrame(m: Ctx, cell: vec2f, o: vec3f, d: vec3f, t0: f32, t1: f32, projPx: f32) -> March {
  let f = frameDir(cell, m.N);
  var r: vec3f; var u: vec3f; frameBasis(f, &r, &u);
  let s = 0.5 / (1.05 * m.R);
  let q0 = o - m.c;
  let A = vec3f(dot(q0,r)*s+0.5, dot(q0,u)*s+0.5, dot(q0,f)/m.R);
  let B = vec3f(dot(d,r)*s, dot(d,u)*s, dot(d,f)/m.R);
  // X4: adaptive step count from the box's projected pixel size (near = more steps, no bands).
  let steps = clamp(i32(ceil(abs(B.z) * (t1 - t0) / (0.8 * 0.12))), 6, 16);  // X3 fixed cap (X4 adaptive regressed)
  let dt = (t1-t0)/f32(steps);
  // X5d: window >= one step so no thin depth slab can be skipped.
  let thick = max(2.0 / 255.0, abs(B.z) * dt * 1.5);
  var tPrev = t0; var inside = t0 > 0.0;
  for (var i=0; i<=steps; i++) {
    let t = t0 + dt*f32(i);
    let S = A + B*t;
    let sol = solid(m, cell, S, 0.0, thick);
    if ((i==0 && t0>0.0) || inside) { inside=sol; tPrev=t; continue; }
    if (sol) {
      var lo=tPrev; var hi=t;
      for (var k=0;k<6;k++) { let mid=0.5*(lo+hi); if (solid(m,cell,A+B*mid,0.0,thick)) { hi=mid; } else { lo=mid; } }
      let Sc=A+B*hi;
      if (coverageAt(m,cell,Sc.xy) > m.thr) { return March(true, hi, Sc.xy); }
      inside=true;
    }
    tPrev=t;
  }
  return March(false,0.0,vec2f(0.0));
}
fn rotY(v: vec3f, a: f32) -> vec3f {
  let c=cos(a); let s=sin(a);
  return vec3f(c*v.x+s*v.z, v.y, -s*v.x+c*v.z);
}

struct VOut { @builtin(position) @invariant pos: vec4f, @location(0) @interpolate(flat) id: u32, @location(1) wpos: vec3f };

@vertex
fn vs(@location(0) corner: vec3f, @builtin(instance_index) ii: u32) -> VOut {
  let b = boxes[ii];
  let p = b.bmin + corner * (b.bmax - b.bmin);
  var o: VOut;
  o.pos = vc.viewProj * vec4f(p,1.0);
  o.id = u32(b.plant);
  o.wpos = p;
  return o;
}

struct FOut { @location(0) id: u32, @location(1) t: f32, @builtin(frag_depth) depth: f32 };

@fragment
fn fsVis(v: VOut) -> FOut {
  let o = vc.origin;
  let d = normalize(v.wpos - o);
  let b = boxes[v.id]; let ins = insts[v.id]; let ip = imps[ins.variant];
  let centre = (b.bmin + b.bmax) * 0.5;
  let oo = rotY((o-centre)/ins.scale, -ins.yaw);
  let dd = rotY(d/ins.scale, -ins.yaw);
  let E = 1.05 * ip.R;
  let inv = 1.0/dd;
  let ta = (vec3f(-E)-oo)*inv; let tb = (vec3f(E)-oo)*inv;
  let tmn = min(ta,tb); let tmx = max(ta,tb);
  let t0 = max(max(tmn.x,tmn.y), max(tmn.z, 0.0));
  let t1 = min(min(tmx.x,tmx.y), tmx.z);
  if (t0 >= t1) { discard; }
  // §5.9A: m.c = 0 — the box centre and the atlas frame centre are the SAME point.
  var m = Ctx(ins.variant, vec3f(0.0), ip.R, ip.grid, ip.res, 0.0, 0.0, 0.35);
  let cell = min(floor(hemiOctEncode(-normalize(dd))*(m.N-1.0)+0.5), vec2f(m.N-1.0));
  let dist = max(length(o-centre), 0.1);
  let lod = clamp(log2(max(0.415*dist/m.R,1.0)), 0.0, 2.0);
  m.lod = lod; m.marchLod = lod;
  let half = 0.5 * length(b.bmax - b.bmin);
  let projPx = half / dist * vc.projScale;
  let res = marchFrame(m, cell, oo, dd, t0, t1, projPx);
  if (!res.hit) { discard; }
  let hp = o + d*res.t;
  let clip = vc.viewProj * vec4f(hp,1.0);
  var out: FOut;
  out.id = v.id; out.t = res.t;
  out.depth = clip.z/clip.w;
  return out;
}
