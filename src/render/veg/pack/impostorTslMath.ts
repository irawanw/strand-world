/* impostorTslMath.ts - R6 hand-written impostor: the pure TSL maths helpers.
 * Purpose: port ONLY the proven hemi-oct / ray-box / dither maths from hemiOct.ts and
 * impostor.frag.glsl into three TSL nodes. No lighting, no march, no material glue.
 * Inputs: module-level uniform nodes uGrid/uExtent/uAtlasPx, synced once per draw from the
 * material bag. Outputs: Fn helpers used by impostorMaterialTsl.ts.
 * Invariants: the same constants and branch order as the GLSL path. How to change safely:
 * re-shoot the WebGL|WebGPU C4 impostor crop after any edit here. */
import {
  Fn, If, uniform, float, int, vec2, vec3, array, select,
  abs, min, max, dot, cross, normalize, floor, mod, fract, sin, exp2, clamp, any,
  lessThan, greaterThan
} from 'three/tsl';

type V2 = ReturnType<typeof vec2>;
type V3 = ReturnType<typeof vec3>;
type F = ReturnType<typeof float>;

export const uGrid = uniform('float');
export const uExtent = uniform('float');
export const uAtlasPx = uniform('float');

/** Inverse of hemiOctEncode from hemiOct.ts (frames sit at grid vertices g/(N-1)). */
export const octDecode = Fn(([o]: [V2]) => {
  // Line for line the GLSL octDecode (impostorRaster.ts), the exact inverse of the
  // bake's octEncode (p = n.xz / |n|1, folded below the equator). The port had a 45-degree rotated
  // decode (q = ((p.x+p.y)/2, (p.x-p.y)/2)): every impostor normal came out rotated and mirrored,
  // so the lit side did not follow the sun and trees jumped dark/light with their yaw (measured:
  // luma 26 at yaw 90 deg vs 77 at yaw 0 on the same field).
  const p = o.mul(2).sub(1);
  const y = float(1).sub(abs(p.x)).sub(abs(p.y));
  const n = vec3(p.x, y, p.y).toVar();
  If(y.lessThan(0), () => {
    n.x.assign(select(p.x.greaterThanEqual(0), float(1), float(-1)).mul(float(1).sub(abs(p.y))));
    n.z.assign(select(p.y.greaterThanEqual(0), float(1), float(-1)).mul(float(1).sub(abs(p.x))));
  });
  return normalize(n);
});

/** GLSL hemiOctEncode: direction -> atlas-grid coordinate. */
export const hemiOctEncode = Fn(([d]: [V3]) => {
  const v = d.toVar();
  v.y.assign(max(v.y, float(0)));
  v.divAssign(abs(v.x).add(v.y).add(abs(v.z)).add(0.00000001));
  return vec2(v.x.add(v.z), v.x.sub(v.z)).mul(0.5).add(0.5);
});

export const hemiOctDecode = Fn(([uv]: [V2]) => {
  const o = uv.mul(2).sub(1);
  const p = vec2(o.x.add(o.y), o.x.sub(o.y)).mul(0.5);
  const y = float(1).sub(abs(p.x)).sub(abs(p.y));
  return normalize(vec3(p.x, y, p.y));
});

/** Frame basis from hemiOct.ts; returns r, u = cross(f, r). Pole guard included. */
export const frameRight = Fn(([f]: [V3]) => {
  const up = select(abs(f.y).greaterThan(0.999), vec3(0, 0, -1), vec3(0, 1, 0));
  return normalize(cross(up, f));
});

export const impHash = Fn(([p]: [V2]) =>
  fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453)));

export const frameUV = Fn(([p, r, u]: [V3, V3, V3]) =>
  vec2(dot(p, r), dot(p, u)).div(float(2).mul(uExtent)).add(0.5));

/** Clamp inside one hemi-oct cell by half a texel of the sampled mip. */
export const atlasUVLod = Fn(([cell, uv, lod]: [V2, V2, F]) => {
  const pad = exp2(lod).mul(0.5).mul(uGrid).div(uAtlasPx);
  return cell.add(clamp(uv, vec2(pad), vec2(float(1).sub(pad)))).div(uGrid);
});

/** Stable 4x4 Bayer (T18): the same three dither tables the GLSL uses. */
export const impBayer = Fn(([p]: [V2]) => {
  const B = array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => float(v)));
  const q = mod(floor(p), 4);
  return float(B.element(int(q.y).mul(4).add(int(q.x)))).add(0.5).div(16);
});

/** Pick one of the three hemi-oct triangle frames around the view (w^4 sharpening). */
export const pickFrame = Fn(([gp, xi]: [V2, F]) => {
  const base = min(floor(gp), vec2(uGrid.sub(2)));
  const fr = gp.sub(base);
  const c0 = vec2(0).toVar(), c1 = vec2(0).toVar(), c2 = vec2(0).toVar(), w = vec3(0).toVar();
  If(fr.x.add(fr.y).lessThan(1), () => {
    c0.assign(base); c1.assign(base.add(vec2(1, 0))); c2.assign(base.add(vec2(0, 1)));
    w.assign(vec3(float(1).sub(fr.x).sub(fr.y), fr.x, fr.y));
  }).Else(() => {
    c0.assign(base.add(vec2(1, 1))); c1.assign(base.add(vec2(1, 0))); c2.assign(base.add(vec2(0, 1)));
    w.assign(vec3(fr.x.add(fr.y).sub(1), float(1).sub(fr.y), float(1).sub(fr.x)));
  });
  w.mulAssign(w); w.mulAssign(w);
  w.divAssign(max(w.x.add(w.y).add(w.z), 0.00000001));
  return select(xi.lessThan(w.x), c0, select(xi.lessThan(w.x.add(w.y)), c1, c2));
});

/** Un-premultiply a mip-averaged albedo sample (CUTOUT_FLOOR = 0.10). */
export const cutoutColour = Fn(([rgb, a]: [V3, F]) => rgb.div(max(a, float(0.10))));

export const anyOutOfFrame = (uv: V2): ReturnType<typeof any> =>
  any(lessThan(uv, vec2(0))).or(any(greaterThan(uv, vec2(1))));
