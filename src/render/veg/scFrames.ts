/* scFrames.ts - a parallel-transported frame for every node of a space-colonize skeleton
 * (OAK2-SC2b: lifted out of render/veg/scTubes.ts so the bark baker can use the SAME frames as the
 * mesh, in a worker, without importing three.js).
 *
 * Why parallel transport: deriving a normal from a world up vector makes the bark seam and the
 * furrows spin around a sinuous limb. Carrying the parent's frame into the child by the minimal
 * rotation keeps the u axis running ALONG the branch, which is what makes plates read as plates.
 *
 * Inputs: the skeleton (position + parent per node). Outputs: three unit vectors per node - tangent,
 * normal, bitangent - right-handed (b = t x n).
 * Invariants: pure, no three.js, no randomness. Same skeleton in, same frames out.
 * How to change safely: scTubes.ts and scBarkPattern.ts must agree, or the baked furrows stop
 * following the mesh's uv. Keep the handedness. */
/** The least a skeleton has to offer: node count, positions and parents. SCResult satisfies it, and
 * so does the compact payload a worker receives, so the baker never needs the whole grow result. */
export interface FrameSource {
  count: number;
  pos: Float32Array;
  parent: Int32Array;
}


/** Rodrigues: rotate `v` by `ang` about the UNIT `axis`. */
function rot(v: Float32Array, o: number, axis: Float32Array, ang: number, out: Float32Array, w: number): void {
  const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c;
  const vx = v[o]!, vy = v[o + 1]!, vz = v[o + 2]!, ax = axis[0]!, ay = axis[1]!, az = axis[2]!;
  const d = ax * vx + ay * vy + az * vz;
  out[w] = vx * c + (ay * vz - az * vy) * s + ax * d * k;
  out[w + 1] = vy * c + (az * vx - ax * vz) * s + ay * d * k;
  out[w + 2] = vz * c + (ax * vy - ay * vx) * s + az * d * k;
}

/** A frame for every node: tangent along the chain, plus a normal and bitangent carried down from
 * the parent so the bark never twists. Roots get a frame from their own child. */
export function chainFrames(res: FrameSource, tan: Float32Array, nrm: Float32Array, bin: Float32Array): void {
  const n = res.count;
  for (let i = 0; i < n; i++) {
    const p = res.parent[i]!;
    if (p >= 0) {
      const dx = res.pos[i * 3]! - res.pos[p * 3]!, dy = res.pos[i * 3 + 1]! - res.pos[p * 3 + 1]!, dz = res.pos[i * 3 + 2]! - res.pos[p * 3 + 2]!;
      const l = Math.hypot(dx, dy, dz) || 1e-6;
      tan[i * 3] = dx / l; tan[i * 3 + 1] = dy / l; tan[i * 3 + 2] = dz / l;
    } else {
      tan[i * 3] = 0; tan[i * 3 + 1] = 1; tan[i * 3 + 2] = 0; // the seed node: up
    }
  }
  for (let i = 0; i < n; i++) {
    const p = res.parent[i]!;
    const tx = tan[i * 3]!, ty = tan[i * 3 + 1]!, tz = tan[i * 3 + 2]!;
    if (p < 0) {
      // Seed frame: the world axis least parallel to the tangent, crossed into a basis.
      const ref = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let nx = ty * ref[2]! - tz * ref[1]!, ny = tz * ref[0]! - tx * ref[2]!, nz = tx * ref[1]! - ty * ref[0]!;
      const l = Math.hypot(nx, ny, nz) || 1e-6;
      nx /= l; ny /= l; nz /= l;
      nrm[i * 3] = nx; nrm[i * 3 + 1] = ny; nrm[i * 3 + 2] = nz;
      bin[i * 3] = ty * nz - tz * ny; bin[i * 3 + 1] = tz * nx - tx * nz; bin[i * 3 + 2] = tx * ny - ty * nx;
      continue;
    }
    const t0x = tan[p * 3]!, t0y = tan[p * 3 + 1]!, t0z = tan[p * 3 + 2]!;
    const c = t0x * tx + t0y * ty + t0z * tz;
    const ax = t0y * tz - t0z * ty, ay = t0z * tx - t0x * tz, az = t0x * ty - t0y * tx;
    const s = Math.hypot(ax, ay, az);
    if (s < 1e-6 || c < -0.999999) {
      // straight on (or a full flip): carry the parent's frame untouched
      nrm[i * 3] = nrm[p * 3]!; nrm[i * 3 + 1] = nrm[p * 3 + 1]!; nrm[i * 3 + 2] = nrm[p * 3 + 2]!;
      bin[i * 3] = bin[p * 3]!; bin[i * 3 + 1] = bin[p * 3 + 1]!; bin[i * 3 + 2] = bin[p * 3 + 2]!;
      continue;
    }
    const inv = 1 / s, ang = Math.atan2(s, c), axis = new Float32Array([ax * inv, ay * inv, az * inv]);
    rot(nrm, p * 3, axis, ang, nrm, i * 3);
    rot(bin, p * 3, axis, ang, bin, i * 3);
  }
}

