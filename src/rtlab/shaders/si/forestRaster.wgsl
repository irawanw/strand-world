// forestRaster.wgsl - F2a: rasterise the R2 forest as instanced cubes. Each fragment marches
// ONLY its own tree's impostor (SI's kind-5 march) and writes id (r32uint) + exact hit t
// (r32float) + exact depth. `__IMPOSTOR_FUNCTIONS__` is replaced with impostor.wgsl at build.
// Two colour targets only (5 MRTs invalidated the pipeline in the first attempt).
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
struct Globals {
  camPos: vec4f, camRight: vec4f, camUp: vec4f, camFwd: vec4f,
  sunDir: vec4f, params: vec4f, iparams: vec4u, lodParams: vec4f,
  prevPos: vec4f, prevRight: vec4f, prevUp: vec4f, prevFwd: vec4f,
  extra: vec4f, planet: vec4f
};
@group(0) @binding(6) var<storage, read> instances: array<Inst>;
@group(0) @binding(9) var<uniform> g: Globals;
var<private> gPx: vec2u = vec2u(0u);
var<private> gImpAlb: u32 = 0u;
var<private> gImpNormal: u32 = 0u;
var<private> gImpVis: u32 = 0u;
@group(0) @binding(11) var<uniform> fsz: vec4u; // same sz buffer as the compute kernel (W, H, ...)
// R2: pinhole + primaryRay + their jitter helpers come from the shared camera.wgsl chunk.
// __CAMERA_FUNCTIONS__
const FLT_MAX = 3.402823466e38;
fn invDir(v: f32) -> f32 { if (v == 0.0) { return FLT_MAX; } return 1.0 / v; }

// __IMPOSTOR_FUNCTIONS__

struct FView { viewProj: mat4x4f, origin: vec4f, proj: vec4f, extra: vec4f };
@group(0) @binding(22) var<storage, read> findices: array<u32>;
@group(0) @binding(23) var<storage, read> fboxes: array<vec4f>;
@group(0) @binding(24) var<storage, read> visible: array<u32>; // culled instance list

// Sun-space depth of the same culled forest boxes. The cube is only an entry proxy; the
// fragment marches the tree's impostor along the light ray and discards on a miss, so open
// ground keeps the clear depth. sunDir points TOWARD the sun, so rays travel along -sunDir.
struct SunCam { viewProj: mat4x4f, sunDir: vec4f, origin: vec4f, pad: vec4f };
@group(0) @binding(25) var<uniform> sc: SunCam;
// Forest mesh slots (forestSlots.ts): forest instance shown as mesh by slot s, and its fade a.
// 16 slots = 4 vec4s; s = copy*4 + lab-tree variant. K=1 reads only the first vec4.
const SLOT_N: u32 = __SLOT_N__u;
@group(0) @binding(26) var<uniform> slotInst: array<vec4u, 4>;
@group(0) @binding(27) var<uniform> slotFade: array<vec4f, 4>;
fn slotInstAt(s: u32) -> u32 { return slotInst[s >> 2u][s & 3u]; }
fn slotFadeAt(s: u32) -> f32 { return slotFade[s >> 2u][s & 3u]; }

// X8 I3: per-tree impostor keep, written by the game from the SAME handoff rule the mesh
// stand uses. bayer4 is the WGSL twin of shaders/lib/dither.glsl:20 (tree.frag.glsl:119):
// mesh keeps bayer < km, impostor keeps bayer >= km -> exact XOR, no doubled/missing tree.
@group(0) @binding(28) var<storage, read> forestKeep: array<f32>;
fn bayer4(px: vec2u) -> f32 {
  let i = px & vec2u(3u);
  let lo = i & vec2u(1u);
  let hi = i / vec2u(2u);
  let a = (2u * lo.x + 3u * lo.y) & 3u;
  let b = (2u * hi.x + 3u * hi.y) & 3u;
  return (f32(4u * a + b) + 0.5) / 16.0;
}
fn handoffDrop(ti: u32) -> bool {
  let n = arrayLength(&forestKeep);
  if (n == 0u) { return false; }
  return bayer4(gPx) >= forestKeep[min(ti, n - 1u)];
}

/** True where a slotted tree's impostor must give way to its mesh (complement of the hero raster). */
fn slotMeshCovers(inst: u32) -> bool {
  let h = fadeHash(gPx, g.iparams.z);
  // MS2F.2: every mesh copy's impostor yields where its mesh is drawn.
  for (var s = 0u; s < SLOT_N; s++) { if (slotInstAt(s) == inst && h < slotFadeAt(s)) { return true; } }
  return false;
}
struct SVOut { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) id: u32, @location(1) wpos: vec3f };
@vertex fn sunVS(@location(0) corner: vec3f, @builtin(instance_index) ii: u32) -> SVOut {
  let fi = visible[ii];
  let o = fi * 2u;
  let bmin = fboxes[o].xyz; let bmax = fboxes[o + 1u].xyz;
  let p = bmin + corner * (bmax - bmin);
  var v: SVOut;
  v.pos = sc.viewProj * vec4f(p, 1.0);
  v.id = findices[fi] + 1u;
  v.wpos = p;
  return v;
}
@fragment fn sunFS(v: SVOut) -> @builtin(frag_depth) f32 {
  // FX7: key the march noise on the WORLD texel grid, not the map pixel. The cascade centre is
  // snapped to whole texels (forestSunPass FX4), so the grid index of map pixel (0,0) is an exact
  // integer read back from the ortho translation; without it every one-texel step of the near map
  // re-rolled every tree's frame pick and coverage cut.
  let vp = sc.viewProj;
  let mapPx = sc.sunDir.w; // this cascade's map size in texels (forestSunPass writeCam)
  let halfPx = 0.5 * mapPx;
  let k = vec2i(i32(round(-halfPx - halfPx * vp[3][0])), i32(round(halfPx - halfPx * vp[3][1])));
  let pxi = vec2i(floor(v.pos.xy));
  gPx = bitcast<vec2u>(vec2i(pxi.x + k.x, k.y - pxi.y));
  gShadowFoot = 2.0 / (length(vec3f(vp[0][0], vp[1][0], vp[2][0])) * mapPx);
  if (handoffDrop(v.id - 1u)) { discard; } // I3: no impostor shadow in the band the mesh casts
  let d = -normalize(sc.sunDir.xyz);
  let o = v.wpos - d * 600.0;
  let hit = marchPlant(v.id - 1u, o, d, true);
  if (!hit.hit) { discard; }
  let c = sc.viewProj * vec4f(o + d * hit.t, 1.0);
  return c.z / c.w;
}

struct VOut { @builtin(position) pos: vec4f, @location(2) @interpolate(flat) bad: u32, @location(0) @interpolate(flat) id: u32, @location(1) wpos: vec3f };
@vertex fn vs(@location(0) corner: vec3f, @builtin(instance_index) ii: u32) -> VOut {
  let fi = visible[ii]; // compacted visible list -> original forest row
  let o = fi * 2u;
  let bmin = fboxes[o].xyz; let bmax = fboxes[o + 1u].xyz;
  let p = bmin + corner * (bmax - bmin); // 8 shared cube corners (indexed geometry)
  var v: VOut;
  // F2a fix: same camera-relative pinhole as the hero raster VS / ray kernel (siMain.ts vs).
  v.pos = pinhole(p);
  v.id = findices[fi] + 1u; // 0 = no hit; +1 so the clear value means empty
  // planner check 22:30: is this row's instance origin inside the box we draw for it?
  let ip = instances[findices[fi]].otw[3].xyz;
  v.bad = select(0u, 1u, any(ip < bmin - vec3f(0.5)) || any(ip > bmax + vec3f(0.5)));
  v.wpos = p;
  return v;
}

override FV_NOMARCH: bool = false; override FV_CHECK: bool = false;
// MS2F.2b debug: mark pixels where slotMeshCovers dropped an impostor so the composite can
// check that a mesh (or some other hit) actually covers them. Never on in the shipped page.
override DBG_HOLE: bool = false;
struct FOut { @location(0) id: u32, @location(1) t: f32, @builtin(frag_depth) depth: f32 };
@fragment fn fs(v: VOut) -> FOut {
  gPx = vec2u(v.pos.xy);
  if (slotMeshCovers(v.id - 1u)) {
    if (DBG_HOLE) { var q: FOut; q.id = 0xFFFFFFFEu; q.t = 1.0; let c0 = pinhole(v.wpos); q.depth = c0.z / c0.w; return q; }
    discard;
  }
  if (handoffDrop(v.id - 1u)) { discard; } // I3: complementary to the mesh's bayer keep
  let o = g.camPos.xyz;
  // User 11-21 'sky in the crown': the compute composite re-marches this tree with ITS ray
  // (TAA / accumulation jitter). Build the bit-identical ray here (siMain.wgsl main 400-404),
  // so both marches agree; the box raster only selects WHICH tree covers the pixel.
  let px = gPx;
  var rng = camSeed(px, g.iparams.z);
  let d = primaryRay(px, fsz.x, fsz.y, g.iparams.z, g.iparams.x, &rng);
  if (FV_CHECK && v.bad != 0u) { var q2: FOut; q2.id = 0xFFFFFFFFu; q2.t = 0.001; q2.depth = 0.0; return q2; }
  if (FV_NOMARCH) { var q: FOut; q.id = v.id; q.t = distance(v.wpos, o); let c0 = pinhole(v.wpos); q.depth = c0.z / c0.w; return q; }
  let hit = marchPlant(v.id - 1u, o, d, false);
  if (!hit.hit) { discard; }
  let hp = o + d * hit.t;
  let clip = pinhole(hp);
  var out: FOut;
  out.id = v.id; out.t = hit.t;
  out.depth = clip.z / clip.w;
  return out;
}
