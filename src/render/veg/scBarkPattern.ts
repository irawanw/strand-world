/* scBarkPattern.ts - the pattern half of the SC tree's bark atlas (OAK2-SC2b).

What this is: the furrows, plates, moss and lichen for ONE tree, baked once into the rectangles
`scBarkAtlas.ts` laid out. The brief's method, line by line:

* The field is evaluated at the texel's real 3D SURFACE POINT (centreline + radius x radial
  direction), so going once round a limb is just moving through space - no wrap math, no seam, and
  nothing can repeat because no two texels of two different trees share a world point.
* Plates are ANISOTROPIC cellular: Worley F2-F1 (the standard cellular distance difference) with the
  domain stretched `plateStretch` (6.5x on the shipped row) ALONG THE LOCAL BRANCH AXIS, so a cell
  comes out ~5.5 cm across and ~35 cm long - ref4/ref5: plates, not blobs. L4's isotropic value and
  Worley noise is what the planner rejected twice as leopard blotches and closed rings, and there is
  deliberately no isotropic term anywhere near that scale here.
* Girth rule: fissure depth is a smoothstep of the limb's radius (0.05 -> 0.25 m), so a 2 cm twig is
  smooth grey-brown like ref10/ref11 and only real wood cracks.
* The one isotropic term is the micro grain inside a plate, at 3.5 mm.
* Moss and lichen are RULES evaluated at the same surface point, never a tiled mask: moss wants the
  side away from the config sun azimuth, the low band and the upward faces, the furrows, and a
  low-frequency (0.45 m) patchiness; lichen wants the plate ridges. Neither has a repeating shape.

Outputs are the SAME four maps the hero program already fetches - albedo (sRGB bytes), tangent-space
normal, roughness in .r, AO in .r - so nothing new happens per frame (F3 rule).

Invariants: pure, no three.js, no DOM, no Math.random; the same skeleton and row give the same bytes
in the worker and in a Node test.

How to change safely: frequencies are in METRES (plateWidthM, warpM, grainM, mossFeatureM), so a
number here means the same physical thing on a 4 m sapling and a 20 m veteran. Keep the frames shared
with the mesh (scFrames.ts) or the furrows stop running along the mesh's u axis. */
import type { OakBarkSc } from '../../config/oakBark';
import { childMaps, type SCBarkChain } from './scBarkAtlas';
import { chainFrames, type FrameSource } from './scFrames';

/** What the baker needs of a skeleton (a worker gets exactly this, not the whole grow result). */
export type SCBakeSource = FrameSource & { radius: Float32Array };

/** What the baker needs of a layout. SCBarkAtlas satisfies it. */
export interface SCBakeLayout {
  w: number;
  h: number;
  plain: SCBarkChain;
  chains: SCBarkChain[];
  patterned: number;
}

/** The four maps, plus what the bake cost. */
export interface SCBarkBake {
  albedo: Uint8Array;
  normal: Uint8Array;
  rough: Uint8Array;
  ao: Uint8Array;
  w: number;
  h: number;
  px: number;
  chains: number;
  /** the bake, measured inside this function (the worker reports it) */
  ms: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const byte = (v: number): number => Math.round(clamp01(v) * 255);

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 1274126177) + Math.imul(seed, 1103515245)) | 0;
  h = (Math.imul(h ^ (h >>> 13), 1274126177)) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Trilinear value noise on a unit lattice - `x`,`y`,`z` are already in CELL units. */
function vnoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz, seed), n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed), n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed), n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed), n111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  return mix(mix(mix(n000, n100, sx), mix(n010, n110, sx), sy), mix(mix(n001, n101, sx), mix(n011, n111, sx), sy), sz);
}

/** Cellular F2 - F1: small between two feature points, so its low values trace the plate EDGES. */
function worley21(x: number, y: number, z: number, seed: number): number {
  const cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
  let f1 = 9, f2 = 9;
  for (let dz = -1; dz <= 2; dz++) {
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -1; dx <= 2; dx++) {
        const gx = cx + dx, gy = cy + dy, gz = cz + dz;
        const hx = hash3(gx, gy, gz, seed), hy = hash3(gx, gy, gz, seed + 91), hz = hash3(gx, gy, gz, seed + 173);
        const ddx = gx + hx - x, ddy = gy + hy - y, ddz = gz + hz - z;
        const d = ddx * ddx + ddy * ddy + ddz * ddz;
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
      }
    }
  }
  return Math.sqrt(f2) - Math.sqrt(f1);
}

/** The chain's node list and the arc length of each node from the chain head. */
function chainWalk(res: SCBakeSource, only: Int32Array, c: SCBarkChain): { nodes: Int32Array; arcs: Float32Array } {
  const nodes = new Int32Array(c.count), arcs = new Float32Array(c.count);
  nodes[0] = c.node0;
  let cur = c.node0;
  for (let k = 1; k < c.count; k++) {
    const nxt = only[cur]!;
    if (nxt < 0) break;
    arcs[k] = arcs[k - 1]! + Math.hypot(res.pos[nxt * 3]! - res.pos[cur * 3]!, res.pos[nxt * 3 + 1]! - res.pos[cur * 3 + 1]!, res.pos[nxt * 3 + 2]! - res.pos[cur * 3 + 2]!);
    nodes[k] = nxt;
    cur = nxt;
  }
  return { nodes, arcs };
}

/** Centre, radius and frame at `along` metres up a chain, linear between nodes (15 floats out). */
function sampleChain(nodes: Int32Array, arcs: Float32Array, res: SCBakeSource, tan: Float32Array, nrm: Float32Array, bin: Float32Array, along: number, out: Float32Array): void {
  let k = 0;
  while (k + 2 < nodes.length && arcs[k + 1]! < along) k++;
  const a = nodes[k]!, b = nodes[Math.min(k + 1, nodes.length - 1)]!;
  const span = arcs[Math.min(k + 1, nodes.length - 1)]! - arcs[k]!;
  const u = span > 1e-6 ? clamp01((along - arcs[k]!) / span) : 0;
  for (let m = 0; m < 3; m++) {
    out[m] = mix(res.pos[a * 3 + m]!, res.pos[b * 3 + m]!, u);
    out[3 + m] = mix(tan[a * 3 + m]!, tan[b * 3 + m]!, u);
    out[6 + m] = mix(nrm[a * 3 + m]!, nrm[b * 3 + m]!, u);
    out[9 + m] = mix(bin[a * 3 + m]!, bin[b * 3 + m]!, u);
  }
  out[12] = mix(res.radius[a]!, res.radius[b]!, u);
  const tl = Math.hypot(out[3]!, out[4]!, out[5]!) || 1;
  out[3] = out[3]! / tl; out[4] = out[4]! / tl; out[5] = out[5]! / tl;
  const nl = Math.hypot(out[6]!, out[7]!, out[8]!) || 1;
  out[6] = out[6]! / nl; out[7] = out[7]! / nl; out[8] = out[8]! / nl;
  const bl = Math.hypot(out[9]!, out[10]!, out[11]!) || 1;
  out[9] = out[9]! / bl; out[10] = out[10]! / bl; out[11] = out[11]! / bl;
}

/** The girth rule as a 0..1 ramp: nothing cracks below `girthFromM`, full fissure at `girthToM`. */
function girthOf(r: number, bark: OakBarkSc): number {
  return smoothstep(bark.girthFromM, bark.girthToM, r);
}

/** Furrow depth 0..1 at one surface point, in the chain's local frame (axis = s, cross = q1,q2). */
function furrowDepth(s: number, q1: number, q2: number, r: number, px: number, py: number, pz: number, bark: OakBarkSc): number {
  const warp = bark.warpM * (vnoise3(q2 / bark.warpFeatureM, s / bark.warpFeatureM, 0.7, bark.seed) - 0.5) * 2;
  const cell = bark.plateWidthM;
  const f = 1 - clamp01(worley21(s / (cell * bark.plateStretch), (q1 + warp) / cell, q2 / cell, bark.seed) / 0.5);
  const sharp = mix(f, f * f * (3 - 2 * f), bark.creaseWeight);
  const girth = girthOf(r, bark);
  const grain = (vnoise3(px / bark.grainM, py / bark.grainM, pz / bark.grainM, bark.seed + 7) - 0.5) * bark.grainWeight;
  return clamp01(1 - sharp * girth + grain * (0.25 + 0.75 * girth));
}

/** Moss and lichen at one surface point, from the RULES - moss wants the shaded side, the low band
 * and the upward faces of crotches and limbs, and the furrows; lichen wants the plate ridges. Both
 * are low-frequency, so neither has a shape that repeats. */
function mossLichen(h: number, r: number, px: number, py: number, pz: number, dx: number, dy: number, dz: number, bark: OakBarkSc, heightM: number, sunX: number, sunZ: number): [number, number] {
  const side = smoothstep(0.55, -0.2, dx * sunX + dz * sunZ); // the whole shaded half wants moss, ref4
  const low = 1 - smoothstep(0, bark.mossLowFrac * heightM, py);
  const up = smoothstep(0.15, 0.6, dy);
  const band = Math.max(low, up * 0.55);
  // Thresholding the 0.45 m patch field (rather than multiplying by it) is what makes the moss come
  // in blobs of >= 0.3 m; a plain multiply shreds it into speckle, which is the L4 failure.
  const patch = smoothstep(0.34, 0.52, vnoise3(px / bark.mossFeatureM, py / bark.mossFeatureM, pz / bark.mossFeatureM, bark.seed + 31));
  // The furrow term only DARKENS moss inside a crack (0.55 floor); if it gates it, the plates chop
  // the moss into 5 cm stripes and the patch stops being a patch.
  const moss = clamp01(bark.mossWeight * girthOf(r * 0.8, bark) * side * band * patch * (0.55 + 0.45 * (1 - h)));
  const lp = vnoise3(px / bark.lichenFeatureM, py / bark.lichenFeatureM, pz / bark.lichenFeatureM, bark.seed + 57);
  // Lichen is bark, not twig: the same girth ramp keeps a 5 mm twig plain grey-brown (ref10/ref11)
  // instead of freckled grey-green.
  const lichen = bark.lichenWeight * girthOf(r * 0.6, bark) * smoothstep(bark.lichenRidgeMin, 1, h) * smoothstep(0.45, 0.8, lp);
  return [moss, lichen];
}

/** Everything the pixel loops read, read once. */
interface Ctx {
  res: SCBakeSource;
  bark: OakBarkSc;
  heightM: number;
  sunX: number;
  sunZ: number;
  tan: Float32Array;
  nrm: Float32Array;
  bin: Float32Array;
  height: Float32Array;
  albedo: Uint8Array;
  rough: Uint8Array;
  ao: Uint8Array;
  w: number;
  h: number;
}

/** Flat, cheap filler for everything that is not a patterned rectangle: the padding, the unused
 * bottom of the atlas and the shared strip the twigs sample. No Worley - this is 3 of every 4 texels
 * of the canvas and it must cost nothing. */
function fillPlain(ctx: Ctx, normal: Uint8Array): void {
  const { bark, albedo, rough, ao, height } = ctx;
  const [frR, frG, frB] = bark.albedoFurrow, [rgR, rgG, rgB] = bark.albedoRidge;
  // Mid bark, not ridge bark: a plain chain is a TWIG, and a bright flat tube crossing the trunk
  // reads as a pale band (the SC2b trunkUp plate). The only variation is the 2-5 mm micro grain -
  // the one isotropic term the brief allows - so it is not a plastic slab either.
  const hMid = 0.55;
  const rB = byte(mix(bark.roughFurrow, bark.roughRidge, hMid)), aB = byte(mix(0.3, 1, hMid));
  for (let i = 0, n = ctx.w * ctx.h; i < n; i++) {
    const i4 = i * 4;
    const h = clamp01(hMid + 0.14 * (vnoise3((i % ctx.w) * 0.6, (i / ctx.w) * 0.6, 0, bark.seed) - 0.5));
    height[i] = h;
    const cR = byte(mix(frR, rgR, h)), cG = byte(mix(frG, rgG, h)), cB = byte(mix(frB, rgB, h));
    albedo[i4] = cR; albedo[i4 + 1] = cG; albedo[i4 + 2] = cB; albedo[i4 + 3] = 255;
    normal[i4] = 128; normal[i4 + 1] = 128; normal[i4 + 2] = 255; normal[i4 + 3] = 255;
    rough[i4] = rough[i4 + 1] = rough[i4 + 2] = rB; rough[i4 + 3] = 255;
    ao[i4] = ao[i4 + 1] = ao[i4 + 2] = aB; ao[i4 + 3] = 255;
  }
}

/** Bake one chain's rectangle: the surface point of every texel, its furrow depth, and the colour,
 * roughness and AO that follow from it. The normal comes later, from the height grid. */
function bakeRect(ctx: Ctx, c: SCBarkChain, nodes: Int32Array, arcs: Float32Array): void {
  const { bark, w } = ctx;
  const smp = new Float32Array(13);
  for (let py = 0; py < c.h; py++) {
    const along = ((py + 0.5) / c.h) * c.len;
    sampleChain(nodes, arcs, ctx.res, ctx.tan, ctx.nrm, ctx.bin, along, smp);
    const cx = smp[0]!, cy = smp[1]!, cz = smp[2]!, r = smp[12]!;
    const nx = smp[6]!, ny = smp[7]!, nz = smp[8]!, bx = smp[9]!, by = smp[10]!, bz = smp[11]!;
    for (let px = 0; px < c.w; px++) {
      const a = ((px + 0.5) / c.w) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const dx = nx * ca + bx * sa, dy = ny * ca + by * sa, dz = nz * ca + bz * sa;
      const sxp = cx + dx * r, syp = cy + dy * r, szp = cz + dz * r;
      const s = sxp * smp[3]! + syp * smp[4]! + szp * smp[5]!; // metres along the branch axis
      const q1 = sxp * nx + syp * ny + szp * nz, q2 = sxp * bx + syp * by + szp * bz;
      const hh = furrowDepth(s, q1, q2, r, sxp, syp, szp, bark);
      const i = (c.y + py) * w + c.x + px, i4 = i * 4;
      ctx.height[i] = hh;
      const [moss, lichen] = mossLichen(hh, r, sxp, syp, szp, dx, dy, dz, bark, ctx.heightM, ctx.sunX, ctx.sunZ);
      const [frR, frG, frB] = bark.albedoFurrow, [rgR, rgG, rgB] = bark.albedoRidge;
      const tM = clamp01(moss * 1.15), tL = lichen;
      ctx.albedo[i4] = byte(mix(mix(frR, rgR, hh), bark.mossColour[0], tM * (1 - tL)) * (1 - tL) + bark.lichenColour[0] * tL);
      ctx.albedo[i4 + 1] = byte(mix(mix(frG, rgG, hh), bark.mossColour[1], tM * (1 - tL)) * (1 - tL) + bark.lichenColour[1] * tL);
      ctx.albedo[i4 + 2] = byte(mix(mix(frB, rgB, hh), bark.mossColour[2], tM * (1 - tL)) * (1 - tL) + bark.lichenColour[2] * tL);
      ctx.albedo[i4 + 3] = 255;
      const rough = mix(bark.roughFurrow, bark.roughRidge, hh) - 0.12 * moss;
      ctx.rough[i4] = ctx.rough[i4 + 1] = ctx.rough[i4 + 2] = byte(rough);
      ctx.rough[i4 + 3] = 255;
      const aO = mix(0.3, 1, hh) - 0.15 * moss;
      ctx.ao[i4] = ctx.ao[i4 + 1] = ctx.ao[i4 + 2] = byte(aO);
      ctx.ao[i4 + 3] = 255;
    }
  }
}

/** Central differences of the height grid, per rectangle: u wraps inside its own rectangle (the ring
 * is continuous there) and v clamps at the ends of the chain. */
function bakeNormals(ctx: Ctx, rects: (SCBarkChain | null)[], normal: Uint8Array): void {
  const { w, height, bark } = ctx;
  for (const c of rects) {
    const x0 = c ? c.x : 0, x1 = c ? c.x + c.w : ctx.w, y0 = c ? c.y : 0, y1 = c ? c.y + c.h : ctx.h;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const xi = c ? x0 + ((x - x0 + 1) % c.w) : Math.min(x + 1, x1 - 1);
        const xm = c ? x0 + ((x - x0 - 1 + c.w) % c.w) : Math.max(x - 1, x0);
        const yp = Math.min(y + 1, y1 - 1), ym = Math.max(y - 1, y0);
        const dzx = (height[y * w + xi]! - height[y * w + xm]!) * bark.normalU;
        const dzy = (height[yp * w + x]! - height[ym * w + x]!) * bark.normalV;
        const inv = 1 / Math.sqrt(dzx * dzx + dzy * dzy + 1);
        const i4 = (y * w + x) * 4;
        normal[i4] = byte((-dzx * inv + 1) * 0.5);
        normal[i4 + 1] = byte((-dzy * inv + 1) * 0.5);
        normal[i4 + 2] = byte((inv + 1) * 0.5);
        normal[i4 + 3] = 255;
      }
    }
  }
}

/** Bake the whole atlas for one grown tree. */
export function bakeSCBarkMaps(res: SCBakeSource, atlas: SCBakeLayout, heightM: number, bark: OakBarkSc): SCBarkBake {
  const t0 = performance.now();
  const w = atlas.w, h = atlas.h, n2 = w * h;
  const tan = new Float32Array(res.count * 3), nrm = new Float32Array(res.count * 3), bin = new Float32Array(res.count * 3);
  chainFrames(res, tan, nrm, bin);
  const ctx: Ctx = {
    res, bark, heightM, sunX: Math.cos(bark.mossSunAzimuthRad), sunZ: Math.sin(bark.mossSunAzimuthRad),
    tan, nrm, bin, height: new Float32Array(n2),
    albedo: new Uint8Array(n2 * 4), rough: new Uint8Array(n2 * 4), ao: new Uint8Array(n2 * 4), w, h
  };
  const normal = new Uint8Array(n2 * 4);
  fillPlain(ctx, normal);
  const rects: (SCBarkChain | null)[] = [null];
  const { only } = childMaps(res);
  for (const c of atlas.chains) {
    if (c.w <= 0) continue;
    const { nodes, arcs } = chainWalk(res, only, c);
    bakeRect(ctx, c, nodes, arcs);
    rects.push(c);
  }
  bakeNormals(ctx, rects, normal);
  let used = 0;
  for (const c of atlas.chains) if (c.w > 0) used += c.w * c.h;
  void 0;
  return { albedo: ctx.albedo, normal, rough: ctx.rough, ao: ctx.ao, w, h, px: used, chains: rects.length - 1, ms: performance.now() - t0 };
}

/** SC2d (planner item c): the MOSS a surface point wants, as a vertex attribute instead of a baked
 * texel. Same >= 0.3 m patch rule the bake uses - thresholding the 0.45 m field is what makes it come
 * in blobs; a plain multiply shreds it into speckle (the L4 failure). No facing term here: the shader
 * already weights the up faces and the shaded side (heroMoss, uKeyDir), and the fragment puts this
 * first inside the cracks. */
export function barkMossAt(r: number, px: number, py: number, pz: number, bark: OakBarkSc, heightM: number): number {
  const patch = smoothstep(0.34, 0.52, vnoise3(px / bark.mossFeatureM, py / bark.mossFeatureM, pz / bark.mossFeatureM, bark.seed + 31));
  const low = 1 - smoothstep(0, bark.mossLowFrac * heightM, py); // the damp band at the base
  return clamp01(bark.mossWeight * girthOf(r * 0.8, bark) * patch * (0.45 + 0.55 * low));
}

/** SC2d item c: the tree's own MACRO variation - the thing a single scanned tile cannot give, since
 * every tile of it has the same large-scale light and dark. Per-tree, per world point, and LOW
 * frequency (a ~2 m wavelength: nothing here reads at under 0.3 m, which is the scale the user said
 * must not repeat). Returns [brightness x 0.88..1.12, hue lean -1..1, damp 0..1 (low trunk)]. */
export function barkMacroAt(px: number, py: number, pz: number, bark: OakBarkSc, heightM: number): [number, number, number] {
  const b = (vnoise3(px / 1.9, py / 1.9, pz / 1.9, bark.seed + 61) - 0.5) * 2;
  const h = (vnoise3(px / 2.6, py / 2.6, pz / 2.6, bark.seed + 67) - 0.5) * 2;
  return [1 + 0.12 * b, h, 1 - smoothstep(0, 0.34 * heightM, py)];
}
