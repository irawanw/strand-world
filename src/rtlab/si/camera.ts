// camera.ts - R2: the CPU twin of camera.wgsl. One camera basis, one viewProj and one frustum
// plane set derived from the SAME globals array the GPU uses. The three former copies built
// yaw/pitch matrices by hand; two of them forgot the camera translation and broke the forest.
// Pure refactor: every expression here is copied from the accepted (globals-based) versions.

export interface CameraBasis {
  pos: number[]; right: number[]; up: number[]; fwd: number[];
  /** tan of the horizontal / vertical half-FOV (world units per view unit). */
  tanX: number; tanY: number;
}

/** Read the one camera basis from globals(): [pos, right+tanX, up+tanY, fwd+spread, ...]. */
export function basisFromGlobals(gf: Float32Array): CameraBasis {
  return {
    pos: [gf[0]!, gf[1]!, gf[2]!],
    right: [gf[4]!, gf[5]!, gf[6]!], tanX: gf[7]!,
    up: [gf[8]!, gf[9]!, gf[10]!], tanY: gf[11]!,
    fwd: [gf[12]!, gf[13]!, gf[14]!],
  };
}

const dot3 = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/**
 * Camera-relative pinhole viewProj (column-major) matching camera.wgsl pinhole() exactly.
 * Used by the forest cull AND the forest vis VS uniform - no separate yaw/pitch copy.
 */
export function viewProjFromGlobals(gf: Float32Array): Float32Array {
  const b = basisFromGlobals(gf);
  const nf = 0.05, ff = 1e5, Az = ff / (ff - nf), Bz = -nf * ff / (ff - nf);
  const rows = [
    [b.right[0]! / b.tanX, b.right[1]! / b.tanX, b.right[2]! / b.tanX, -dot3(b.right, b.pos) / b.tanX],
    [b.up[0]! / b.tanY, b.up[1]! / b.tanY, b.up[2]! / b.tanY, -dot3(b.up, b.pos) / b.tanY],
    [b.fwd[0]! * Az, b.fwd[1]! * Az, b.fwd[2]! * Az, -dot3(b.fwd, b.pos) * Az + Bz],
    [b.fwd[0]!, b.fwd[1]!, b.fwd[2]!, -dot3(b.fwd, b.pos)],
  ];
  const vp = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) vp[c * 4 + r] = rows[r]![c]!;
  return vp;
}

/** Six world-space frustum planes (nx,ny,nz,d) for the hero cull, from the same camera basis. */
export function frustumPlanesFromGlobals(gf: Float32Array): Float32Array {
  const b = basisFromGlobals(gf);
  const pl: number[][] = [];
  const add = (n: number[], off: number): void => {
    pl.push([n[0]!, n[1]!, n[2]!, -dot3(n, b.pos) + off]);
  };
  add(b.fwd, -0.1);
  for (const s of [1, -1]) add(b.right.map((v, k) => s * v + b.fwd[k]! * b.tanX), 0);
  for (const s of [1, -1]) add(b.up.map((v, k) => s * v + b.fwd[k]! * b.tanY), 0);
  const fp = new Float32Array(24);
  pl.forEach((v, i) => fp.set(v, i * 4));
  return fp;
}

const norm3 = (v: number[]): number[] => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross3 = (a: number[], b: number[]): number[] =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

/**
 * Snap a cascade centre to the light-space grid of `step` metres (a whole number of shadow
 * texels), in the same basis sunOrthoVP builds. The part along the sun is kept: depth along the
 * light is not quantised. Without this the map re-rasterises at a sub-texel offset whenever the
 * centre moves, so every shadow edge swims back and forth while the camera walks (FX4).
 */
export function snapSunCentre(centre: number[], sun: number[], step: number): number[] {
  const z = norm3(sun), x = norm3(cross3([0, 1, 0], z)), y = cross3(z, x);
  const a = Math.round(dot3(x, centre) / step) * step;
  const b = Math.round(dot3(y, centre) / step) * step;
  const c = dot3(z, centre);
  return [0, 1, 2].map((k) => x[k]! * a + y[k]! * b + z[k]! * c);
}

/**
 * FX6: the far cascade fitted to a whole world AABB (the forest), for one sun. Returns the light-
 * space centre, the half-width so the box sits inside 80 % of the map (the shader fades the outer
 * 20 % to lit) and the half-depth along the sun, each with `margin` m added.
 */
export function fitSunBox(bmin: number[], bmax: number[], sun: number[], margin: number): { centre: number[]; half: number; depth: number } {
  const z = norm3(sun), x = norm3(cross3([0, 1, 0], z)), y = cross3(z, x);
  const centre = [0, 1, 2].map((k) => 0.5 * (bmin[k]! + bmax[k]!));
  let ex = 0, ez = 0;
  for (let i = 0; i < 8; i++) {
    const p = [i & 1 ? bmax[0]! : bmin[0]!, i & 2 ? bmax[1]! : bmin[1]!, i & 4 ? bmax[2]! : bmin[2]!];
    const d = [p[0]! - centre[0]!, p[1]! - centre[1]!, p[2]! - centre[2]!];
    ex = Math.max(ex, Math.abs(dot3(x, d)), Math.abs(dot3(y, d)));
    ez = Math.max(ez, Math.abs(dot3(z, d)));
  }
  return { centre, half: ex / 0.8 + margin, depth: ez + margin };
}

/**
 * Orthographic light camera for the forest sun-depth cascades. z points TOWARD the sun (the
 * view backward axis), so shadow rays travel along -z. `half` is the half-extent of the
 * square frustum in light space; the eye is pushed `depth` m up-sun and the depth range is
 * 2 * depth, so the box covers +-depth along the sun around the centre (default 600 m).
 */
export function sunOrthoVP(centre: number[], half: number, sun: number[], depth = 600): Float32Array {
  const z = norm3(sun), x = norm3(cross3([0, 1, 0], z)), y = cross3(z, x);
  const eye = centre.map((c, k) => c + z[k]! * depth);
  const view = new Float32Array([x[0]!, y[0]!, z[0]!, 0, x[1]!, y[1]!, z[1]!, 0, x[2]!, y[2]!, z[2]!, 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1]);
  const n = 1, f = 2 * depth, r = half;
  const proj = new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, 1 / (n - f), 0, 0, 0, n / (n - f), 1]);
  const vp = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++)
    vp[c * 4 + row] = proj[row]! * view[c * 4]! + proj[4 + row]! * view[c * 4 + 1]! +
      proj[8 + row]! * view[c * 4 + 2]! + proj[12 + row]! * view[c * 4 + 3]!;
  return vp;
}
