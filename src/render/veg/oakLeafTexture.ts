/* OAK1-L7b (LAB ONLY): the albedo detail baked ONCE for the near 3D oak leaves.
 *
 * Why a texture and not shader maths: the repo rule is no procedural noise in a live shader
 * (F3 measured 5.5 ms for noise in this program), and the leaf's veins are a fixed feature of
 * a leaf, not something that varies frame to frame - so they are drawn here, once, at load,
 * and the shader only fetches. This mirrors what the sprite already does for the far cards:
 * the leaf's own colour variation comes from a picture, not from a formula.
 *
 * Inputs: `OakLeafTex` (src/config/oakLab.ts OAK_LAB_LEAF_TEX) - the texture size, how many
 *   side-vein pairs, and how strong each feature is.
 * Outputs: `oakLeafTexPixels` = the raw RGBA bytes, sRGB, row 0 at v = 0 which is the LEAF
 *   STALK end (the geometry writes uv.v = t along the blade, uv.u = across it);
 *   `bakeOakLeafTexture` wraps the same bytes in a THREE.DataTexture for the sampler.
 * Invariants: the values MULTIPLY the leaf albedo (uLeaf3dColor), so 1 is the leaf's own
 *   colour - everything here is a relative lightening or darkening, never a hue. It is pure
 *   and seeded, so the same row always bakes the same bytes (no Math.random).
 * How to change safely: features are additive on a base of 1; keep the mean near 1 or the
 *   leaves shift colour, and re-run `oakLeafTexture.test.ts`, which pins the midrib lighter
 *   than the blade, the margin lighter than the interior, and the vein count.
 */
import * as THREE from 'three';

export interface OakLeafTex {
  /** Texture edge in texels (square). 128 is plenty: a near leaf is a few hundred px. */
  size: number;
  /** Side-vein PAIRS branching off the midrib (an oak runs 4-6). */
  veins: number;
  /** Half-width of the midrib in uv, at the stalk end (it tapers to the tip). */
  midrib: number;
  /** How far inside the margin the pale edge starts, in uv. A HAIRLINE (0.035): at 0.1 it
   * read as a thick cartoon outline, which is what the planner flagged on l7b. */
  margin: number;
  /** Gain on the veins' lightening. */
  veinGain: number;
  /** Gain on the broad, slow blotching of the blade (0 = a flat leaf). */
  blotch: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Hash of an integer lattice point, in [0,1). The repo's rule for every random choice: a
 * pure function of coordinates, never Math.random, so a bake is reproducible. */
function lattice(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Bilinear value noise over that lattice, one octave - the blade's slow mottling. */
function blot(u: number, v: number): number {
  const gx = u * 3, gy = v * 3;
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = smooth(gx - x0), fy = smooth(gy - y0);
  const a = lattice(x0, y0), b = lattice(x0 + 1, y0);
  const c = lattice(x0, y0 + 1), d = lattice(x0 + 1, y0 + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Distance from p to the segment a->b, in uv space. */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax, vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len > 1e-9 ? clamp01(((px - ax) * vx + (py - ay) * vy) / len) : 0;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/** One texel's albedo multiplier.
 *
 * The blade sits BELOW the row's colour and the features are the places that are NOT darkened
 * - not pale marks painted on a base of 1, which would clip to white and read as nothing,
 * since 1 already IS the leaf's full colour. */
function texel(u: number, v: number, t: OakLeafTex): number {
  const across = Math.abs(u - 0.5);
  // The midrib: a pale spine, widest at the stalk, tapering to the tip.
  const rib = 1 - smooth((across - t.midrib * (1 - 0.6 * v)) / 0.012);
  // The side veins branch off the rib and run out and UP toward the lobe under the margin.
  let vein = 0;
  for (let k = 0; k < t.veins; k++) {
    const v0 = (k + 1) / (t.veins + 1);
    for (const sgn of [-1, 1]) {
      vein = Math.max(vein, 1 - smooth(segDist(u, v, 0.5, v0, 0.5 + sgn * 0.46, v0 + 0.1) / 0.014));
    }
  }
  // The margin is lighter than the blade (ref6/ref7: the edge catches the sky).
  const edge = smooth((across - (0.5 - t.margin)) / 0.018);
  const lit = Math.max(rib, t.veinGain * vein, edge);
  return 1 - t.blotch * 0.5 + t.blotch * blot(u, v) - 0.24 * (1 - lit);
}

/** The baked bytes, row 0 at the stalk end. Pure: same row, same bytes. */
export function oakLeafTexPixels(t: OakLeafTex): Uint8Array {
  const n = Math.max(8, Math.round(t.size));
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const v = j / (n - 1);
    for (let i = 0; i < n; i++) {
      const c = clamp01(texel(i / (n - 1), v, t));
      const g = Math.round(c * 255);
      const o = (j * n + i) * 4;
      out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = 255;
    }
  }
  return out;
}

/** The same bytes as a sampler-ready texture: sRGB, clamped, mip-mapped (a near leaf runs a
 * few hundred pixels across, so it does read a mip or two). */
export function bakeOakLeafTexture(t: OakLeafTex): THREE.DataTexture {
  const n = Math.max(8, Math.round(t.size));
  const tex = new THREE.DataTexture(oakLeafTexPixels(t), n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
