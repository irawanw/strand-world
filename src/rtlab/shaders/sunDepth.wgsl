// sunDepth.wgsl - SHV1c: orthographic sun shadow map using the SAME impostor march as the
// primary vis pass. Box back faces are proxies only; we march the tree and discard on miss so
// the stored depth is a real crown hit (and open ground keeps the clear value 1.0).
// Concatenate common.wgsl FIRST (Box/Ctx/March/hemiOct/frameDir/frameBasis).
struct SunCam { viewProj: mat4x4f, invViewProj: mat4x4f, sunFwd: vec3f, projScale: f32 };
@group(0) @binding(0) var<uniform> sc: SunCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var<storage, read> insts: array<Inst>;
@group(0) @binding(3) var<storage, read> imps: array<Imp>;
@group(0) @binding(4) var nd0: texture_2d<f32>;
@group(0) @binding(5) var nd1: texture_2d<f32>;
@group(0) @binding(6) var nd2: texture_2d<f32>;
@group(0) @binding(7) var ssamp: sampler;
struct Inst { yaw: f32, scale: f32, variant: u32, pad: f32, tint: vec3f, pad2: f32 };
struct Imp { center: vec3f, R: f32, grid: f32, res: f32, pad0: f32, pad1: f32 };
struct Ctx { vid: u32, c: vec3f, R: f32, N: f32, res: f32, lod: f32, marchLod: f32, thr: f32 };
struct March { hit: bool, t: f32, uv: vec2f };

fn sampleND(v: u32, uv: vec2f, lod: f32) -> vec4f {
  if (v == 0u) { return textureSampleLevel(nd0, ssamp, uv, lod); }
  if (v == 1u) { return textureSampleLevel(nd1, ssamp, uv, lod); }
  return textureSampleLevel(nd2, ssamp, uv, lod);
}
fn atlasUV(m: Ctx, cell: vec2f, uv: vec2f) -> vec2f {
  let pad = exp2(m.lod) * 0.5 / m.res;
  return vec2f((cell.x + clamp(uv.x, pad, 1.0-pad)) / m.N,
               (m.N - 1.0 - cell.y + (1.0 - clamp(uv.y, pad, 1.0-pad))) / m.N);
}
fn solid(m: Ctx, cell: vec2f, s: vec3f, thick: f32) -> bool {
  if (any(s.xy < vec2f(0.0)) || any(s.xy > vec2f(1.0))) { return false; }
  let dz = sampleND(m.vid, atlasUV(m, cell, s.xy), m.marchLod).ba;
  let z = dz.x / max(dz.y, 0.02) * 2.1 - 1.05; // full-range depth atlas (bakel0 depthFull, 11-20)
  return dz.y > 0.02 && s.z <= z && s.z >= z - thick;
}
fn coverageAt(m: Ctx, cell: vec2f, uv: vec2f) -> f32 {
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 0.0; }
  return sampleND(m.vid, atlasUV(m, cell, uv), m.marchLod).a;
}
fn marchFrame(m: Ctx, cell: vec2f, o: vec3f, d: vec3f, t0: f32, t1: f32, projPx: f32) -> March {
  let f = frameDir(cell, m.N);
  var r: vec3f; var u: vec3f; frameBasis(f, &r, &u);
  let s = 0.5 / (1.05 * m.R);
  let q0 = o - m.c;
  let A = vec3f(dot(q0,r)*s+0.5, dot(q0,u)*s+0.5, dot(q0,f)/m.R);
  let B = vec3f(dot(d,r)*s, dot(d,u)*s, dot(d,f)/m.R);
  let steps = clamp(i32(ceil(projPx / 24.0)), 16, 64);
  let dt = (t1-t0)/f32(steps);
  let thick = max(2.0/255.0, abs(B.z)*dt*1.5);
  var tPrev = t0; var inside = t0 > 0.0;
  for (var i=0; i<=steps; i++) {
    let t = t0 + dt*f32(i);
    let S = A + B*t;
    let sol = solid(m, cell, S, thick);
    if ((i==0 && t0>0.0) || inside) { inside=sol; tPrev=t; continue; }
    if (sol) {
      var lo=tPrev; var hi=t;
      for (var k=0;k<6;k++) { let mid=0.5*(lo+hi); if (solid(m,cell,A+B*mid,thick)) { hi=mid; } else { lo=mid; } }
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

struct VOut { @builtin(position) pos: vec4f, @location(0) wpos: vec3f, @location(1) @interpolate(flat) id: u32 };
@vertex
fn vs(@location(0) corner: vec3f, @builtin(instance_index) ii: u32) -> VOut {
  let b = boxes[ii];
  let p = b.bmin + corner * (b.bmax - b.bmin);
  var o: VOut; o.pos = sc.viewProj * vec4f(p,1.0); o.wpos = p; o.id = u32(b.plant); return o;
}

@fragment
fn fs(v: VOut) -> @builtin(frag_depth) f32 {
  // SHV1d: @builtin(position) in the fragment stage is FRAMEBUFFER PIXELS, not NDC.
  // Ortho rays are all parallel to the sun forward; start 400 m before the fragment wpos.
  let d = normalize(sc.sunFwd);
  let o = v.wpos - d * 400.0;
  let b = boxes[v.id]; let ins = insts[v.id]; let ip = imps[ins.variant];
  let centre = (b.bmin + b.bmax) * 0.5;
  let oo = rotY((o-centre)/ins.scale, -ins.yaw);
  let dd = rotY(d/ins.scale, -ins.yaw);
  let E = 1.05 * ip.R;
  let inv = 1.0/dd;
  let ta = (vec3f(-E)-oo)*inv; let tb = (vec3f(E)-oo)*inv;
  let tmn = min(ta,tb); let tmx = max(ta,tb);
  let t0 = max(max(tmn.x,tmn.y), max(tmn.z,0.0));
  let t1 = min(min(tmx.x,tmx.y), tmx.z);
  if (t0 >= t1) { discard; }
  var m = Ctx(ins.variant, vec3f(0.0), ip.R, ip.grid, ip.res, 0.0, 0.0, 0.35);
  let cell = min(floor(hemiOctEncode(-normalize(dd))*(m.N-1.0)+0.5), vec2f(m.N-1.0));
  let dist = max(length(o-centre), 0.1);
  m.lod = clamp(log2(max(0.415*dist/m.R,1.0)),0.0,2.0); m.marchLod = m.lod;
  let half = 0.5 * length(b.bmax - b.bmin);
  let res = marchFrame(m, cell, oo, dd, t0, t1, half/dist*sc.projScale);
  if (!res.hit) { discard; }
  let hp = o + d*res.t;
  let c = sc.viewProj * vec4f(hp,1.0);
  return c.z / c.w;
}
