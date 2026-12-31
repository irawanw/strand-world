/* mergeParts.ts - copy several small geometries into one draw, once at boot.
 *
 * Purpose: trees, palms and bushes are each assembled from parts (branches +
 * leaves + the ground mark, or twigs + leaf cards). Every kind used to carry
 * its own element-wise merge loop; this is the single copy (R6,
 * docs/REFACTOR_HANDOFF.md 4).
 * Inputs: `parts`, each with the `aPart` flag its vertices carry (0 trunk/twig,
 * 1 leaf, 2 ground mark - the values the vertex shaders branch on), plus
 * optional `extras`: a bark colour (aBark), a height constant (aHeight) and
 * the crown pass (radial normal pull + aDepth), which only crown kinds want.
 * Outputs: one indexed BufferGeometry with position/normal/uv/aPart and, when
 * asked, aBark/aHeight/aDepth; the bounding box is computed.
 * Invariants:
 * - Element-wise copy on purpose: ~5 k vertices, a handful of variants, at
 *   boot. No typed-array trickery to save milliseconds nobody spends.
 * - The attribute set must stay exactly what the matching vertex shader
 *   declares. Adding one here without the shader (or vice versa) is a silent
 *   undefined attribute, not an error.
 * - The crown pass is gated on `crownNormals`: bush cards keep their quad
 *   normals (the albedo bake was shot with them), so running the pass there
 *   would relight every bush.
 * How to change safely: run `node tools/golden.mjs --label X --against
 * baseline` after any edit - the grove cam covers all three kinds. */
import * as THREE from 'three';

/** One source geometry and the `aPart` flag every vertex of it carries. */
export interface MergePart {
  geo: THREE.BufferGeometry;
  part: number;
}

export interface MergeExtras {
  /** Fill aBark with this colour (treeBarkGain already applied by the caller). */
  bark?: THREE.Color;
  /** Fill aHeight with this constant. treeAssets passes 0 and overwrites the
   * attribute from the merged bounding box; palms pass their trunk height. */
  heightM?: number;
  /** Run the crown-normal pass over part===1 vertices and fill aDepth. */
  crownNormals?: boolean;
}

/* Crown normals (): a crown is a pile of flat cards, so it
 * shades as a pile of cards - the ones facing the key burn, the rest go flat
 * dark, and at 20 m that is the "confetti" the review saw. Pull every leaf
 * vertex's normal 70 % toward the direction OUT of the crown's bounding-box
 * centre and the crown reads as a dome. The same distance, normalised by the
 * crown radius, becomes `aDepth`: the fragment spends it as ambient occlusion
 * (inner leaves 0.6, shell leaves 1.0), which is what gives a crown volume
 * instead of one even green blob. */
function crownPass(
  position: Float32Array,
  normal: Float32Array,
  aPart: Float32Array,
  verts: number
): Float32Array {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let leafVerts = 0;
  for (let i = 0; i < verts; i++) {
    if (aPart[i] !== 1) continue;
    const px = position[i * 3]!;
    const py = position[i * 3 + 1]!;
    const pz = position[i * 3 + 2]!;
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    minZ = Math.min(minZ, pz);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
    maxZ = Math.max(maxZ, pz);
    leafVerts++;
  }
  const aDepth = new Float32Array(verts);
  if (leafVerts === 0) return aDepth;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  let radius = 1e-3;
  for (let i = 0; i < verts; i++) {
    if (aPart[i] !== 1) continue;
    const d = Math.hypot(position[i * 3]! - cx, position[i * 3 + 1]! - cy, position[i * 3 + 2]! - cz);
    if (d > radius) radius = d;
  }
  for (let i = 0; i < verts; i++) {
    if (aPart[i] !== 1) continue;
    const dx = position[i * 3]! - cx;
    const dy = position[i * 3 + 1]! - cy;
    const dz = position[i * 3 + 2]! - cz;
    const d = Math.max(Math.hypot(dx, dy, dz), 1e-4);
    // normalise(cardNormal + 0.7 * radial) == the agreed // mix(cardNormal, radial, 0.7) for a unit card normal.
    const k = 0.7 / d;
    const nx = normal[i * 3]! + dx * k;
    const ny = normal[i * 3 + 1]! + dy * k;
    const nz = normal[i * 3 + 2]! + dz * k;
    const nl = Math.max(Math.hypot(nx, ny, nz), 1e-6);
    normal[i * 3] = nx / nl;
    normal[i * 3 + 1] = ny / nl;
    normal[i * 3 + 2] = nz / nl;
    aDepth[i] = Math.min(d / radius, 1);
  }
  return aDepth;
}

/** Merge `parts` into one geometry; see MergeExtras for the optional
 * per-variant attributes. */
export function mergeParts(
  parts: readonly MergePart[],
  extras: MergeExtras = {}
): THREE.BufferGeometry {
  let verts = 0;
  let indices = 0;
  for (const p of parts) {
    verts += p.geo.getAttribute('position').count;
    indices += p.geo.index ? p.geo.index.count : 0;
  }
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const aPart = new Float32Array(verts);
  const aBark = extras.bark ? new Float32Array(verts * 3) : undefined;
  const aHeight = extras.heightM !== undefined ? new Float32Array(verts) : undefined;
  const index = new Uint32Array(indices);
  let vOut = 0;
  let iOut = 0;
  for (const { geo, part } of parts) {
    const pos = geo.getAttribute('position');
    const nrm = geo.getAttribute('normal');
    const uvs = geo.getAttribute('uv');
    const count = pos.count;
    for (let i = 0; i < count; i++) {
      const v = vOut + i;
      position[v * 3] = pos.getX(i);
      position[v * 3 + 1] = pos.getY(i);
      position[v * 3 + 2] = pos.getZ(i);
      if (nrm) {
        normal[v * 3] = nrm.getX(i);
        normal[v * 3 + 1] = nrm.getY(i);
        normal[v * 3 + 2] = nrm.getZ(i);
      } else {
        normal[v * 3 + 1] = 1;
      }
      if (uvs) {
        uv[v * 2] = uvs.getX(i);
        uv[v * 2 + 1] = uvs.getY(i);
      }
      aPart[v] = part;
      if (aBark && extras.bark) {
        aBark[v * 3] = extras.bark.r;
        aBark[v * 3 + 1] = extras.bark.g;
        aBark[v * 3 + 2] = extras.bark.b;
      }
      if (aHeight && extras.heightM !== undefined) aHeight[v] = extras.heightM;
    }
    if (geo.index) {
      for (let i = 0; i < geo.index.count; i++) index[iOut + i] = vOut + geo.index.getX(i);
      iOut += geo.index.count;
    }
    vOut += count;
  }
  const aDepth = extras.crownNormals ? crownPass(position, normal, aPart, verts) : undefined;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  if (aBark) geo.setAttribute('aBark', new THREE.BufferAttribute(aBark, 3));
  if (aHeight) geo.setAttribute('aHeight', new THREE.BufferAttribute(aHeight, 1));
  if (aDepth) geo.setAttribute('aDepth', new THREE.BufferAttribute(aDepth, 1));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingBox();
  return geo;
}
