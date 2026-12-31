/* impostorBake.ts (V1b) - photographing a generated tree, and the quad that stands
 * in for it past `lodM`.
 * Purpose: `treeAssets.ts` generates the meshes; this file turns each one into
 *   (a) one row of the shared RGBA16F impostor atlas - albedo + coverage shot from
 *   eight azimuths with no lighting - and (b) the flat billboard quad whose uv
 *   points at the picture of itself the eye is closest to.
 * Inputs: the live WebGLRenderer (borrowed for 8 x variants scissored passes, then
 *   given back exactly as it was), the merged variant geometries (position/uv/
 *   aPart/aBark + a bounding box), one leaf sprite per species.
 * Outputs: one mipmapped HalfFloat texture, and one quad per variant.
 *
 * Layout:
 * - atlas: `TREE_VIEWS` columns x one row per variant, `ATLAS_CELL_PX` cells.
 *   Column i is shot from azimuth i * 45 deg (XZ, +Z at 0, toward +X).
 * - billboard: one quad in the plane x = across, y = up from the root, sized to the
 *   bake's ortho extents, uv 0..1 inside its row. 2 triangles.
 *
 * Invariants:
 * - The atlas is UNLIT (BAKE_FRAG has no light term). `tree.frag.glsl` re-lights it
 *   from a reconstructed normal; baking one frame's dawn into it would freeze that
 *   lighting for the whole day.
 * - Coverage is alpha, rgb is albedo, and the bake runs with NO blending, so inside
 *   a silhouette a == 1 exactly. The mip chain then averages covered and cleared
 *   texels together, which is what the fragment shader un-multiplies.
 * - The bake cuts on the LEAF alpha only (`vLeaf > 0.5`): a twig samples the leaf
 *   texture at mostly-transparent bark uv, and cutting there erases the trunk from
 *   the tree's own picture.
 * - The billboard's world extents ARE the bake's extents (same `half`, same `cy`)
 *   and its x axis is that camera's own right vector, so the mesh and the billboard
 *   crossfade with no size pop and the picture is neither mirrored nor rotated.
 * - The azimuth convention belongs to `impostor.vert.glsl` as much as to
 *   `bakeCamera` (both use `atan(toCam.x, toCam.z)`); change one and change the
 *   other, or every distant tree shows its back.
 *
 * How to change safely: view count and cell size are read by the caller into the
 *   TreeAssets record and shipped as uniforms, so nothing else hardcodes them. An
 *   atlas bug is silent at boot - it shows as a black quad, a rotated tree or a
 *   birch wearing a pine's leaf, so re-shoot `veg_grove_far` and `vista` after any
 *   edit here. */
import * as THREE from 'three';
import { bakeOneMesh } from './bakeSession';

/** The baked views per tree (PLAN V1b: 8-view impostor). Column i is shot from
 * azimuth i * 45 deg; `impostor.vert.glsl` bins the camera's azimuth the same way,
 * so the two agree by construction and a shared constant is the only source. */
export const TREE_VIEWS = 8;

/** One atlas cell's edge, in pixels. The brief's 512 px would be 4096x3072 of
 * RGBA16F (100 MB + mips) for 6 x 8 cells; 384 px is 28 MB + mips and the picture
 * is never minified below ~25 px at the distances this LOD is used at (a 15 m pine
 * at 800 m is 27 px tall at 1440p), so the last 128 px buy nothing. */
export const ATLAS_CELL_PX = 384;

/** Only what the bake reads from a variant, so this file does not depend on the
 * asset record (and cannot drift into a cycle with the file that builds it).
 * `species` is an open string (V1c): the bake never reads it - the atlas ROW is the
 * variant index - but a palm kind must be bakeable without importing the tree
 * species union. */
export interface BakeSubject {
  species: string;
  mesh: THREE.BufferGeometry;
}

/** The bake's framing for one variant: the ortho half-extent and centre every
 * picture is shot with, and therefore the billboard quad's extents too. */
function bakeFrame(box: THREE.Box3): { half: number; cy: number } {
  const across = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const height = box.max.y - box.min.y;
  return { half: 0.55 * Math.max(across, height), cy: (box.min.y + box.max.y) * 0.5 };
}

/** The billboard: one quad of the bake's extents, uv 0..1 inside its atlas row.
 * `impostor.vert.glsl` places it with the camera's own right vector, so this
 * geometry is only ever the flat template; x is across, y is up from the root.
 * It carries `aHeight` for the same reason the mesh does: the shader normalises
 * the wind bend by the tree's own height, and an attribute the geometry does not
 * supply reads as (0,0,0,1), which makes `ownH` 1e-3 and the (h/H)^2 bend term
 * explode - the quad is thrown kilometres downwind and comes back as a white fog
 * dot at the horizon (measured 10-31 in tools/wip/tree_sandbox.html at 120 m). */
export function billboardGeometry(box: THREE.Box3): THREE.BufferGeometry {
  const { half, cy } = bakeFrame(box);
  const yLo = cy - half;
  const yHi = cy + half;
  const position = new Float32Array([
    -half, yLo, 0, half, yLo, 0, half, yHi, 0, -half, yHi, 0
  ]);
  const normal = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const height = new Float32Array(4).fill(box.max.y);
  geo.setAttribute('aHeight', new THREE.BufferAttribute(height, 1));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** Unlit albedo + coverage, for the bake only: the atlas must not carry this
 * frame's lighting (see tree.frag.glsl's first invariant). */
const BAKE_VERT = /* glsl */ `
attribute float aPart;
attribute vec3 aBark;
varying vec2 vUv;
varying float vLeaf;
varying vec3 vBark;
void main() {
  vUv = uv;
  vLeaf = aPart;
  vBark = aBark;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BAKE_FRAG = /* glsl */ `
uniform sampler2D uLeaf;
varying vec2 vUv;
varying float vLeaf;
varying vec3 vBark;
void main() {
  vec4 leaf = texture2D(uLeaf, vUv);
  // Leaves only: a twig samples the leaf texture at bark coordinates, where the
  // map is mostly transparent, and cutting there erases the trunk (bush.frag's
  // runtime rule, applied to the bake as well or the picture has no trunk in it).
  if (vLeaf > 0.5 && leaf.a < 0.5) discard;
  gl_FragColor = vec4(mix(vBark, leaf.rgb, vLeaf), 1.0);
}`;

/** One orthographic camera per view: view i sits at azimuth i * 45 deg (XZ, +Z at
 * 0, toward +X), looking at the crown centre, framing the tree with 10 % margin.
 * The azimuth convention is the shader's (`atan(toCam.x, toCam.z)`), and three's
 * own camera right at that azimuth is the vector the billboard builds, so the
 * picture is neither mirrored nor rotated. */
function bakeCamera(box: THREE.Box3, view: number): THREE.OrthographicCamera {
  const { half, cy } = bakeFrame(box);
  const a = (view * Math.PI * 2) / TREE_VIEWS;
  const dist = half * 6 + 2;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, dist * 3);
  cam.position.set(Math.sin(a) * dist, cy, Math.cos(a) * dist);
  cam.lookAt(0, cy, 0);
  return cam;
}

/** Render every variant eight times into one RGBA16F target: albedo + coverage, no
 * lighting, no fog. The renderer's state is saved and restored around it. Each row
 * wears its own species' sprite, so the billboard of a pine is not a birch's leaf.
 * `leaves` is keyed by an open string so a kind outside the tree species union (a
 * palm, V1c) can be baked with its own sprite. */
export function bakeAtlas(
  renderer: THREE.WebGLRenderer,
  variants: readonly BakeSubject[],
  leaves: Record<string, THREE.Texture>
): THREE.Texture {
  const rows = variants.length;
  const rt = new THREE.WebGLRenderTarget(ATLAS_CELL_PX * TREE_VIEWS, ATLAS_CELL_PX * rows, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true
  });
  rt.texture.name = 'treeAtlas';
  // Mips are what stop a distant crown's cutout edges from shimmering as the eye
  // moves. three generates them when it UNBINDS a target whose texture says so
  // (WebGLRenderer: updateRenderTargetMipmap), so the flag stays off during the 48
  // cell passes and one empty render at the end asks for the chain once.
  rt.texture.generateMipmaps = false;
  const mat = new THREE.ShaderMaterial({
    name: 'tree.impostorBake',
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    uniforms: { uLeaf: { value: leaves[variants[0]!.species]! } },
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(variants[0]!.mesh, mat);
  const { scene, session } = bakeOneMesh(renderer, rt, mat, mesh);
  for (let row = 0; row < rows; row++) {
    mat.uniforms.uLeaf!.value = leaves[variants[row]!.species]!;
    const box = variants[row]!.mesh.boundingBox!;
    for (let view = 0; view < TREE_VIEWS; view++) {
      const x = view * ATLAS_CELL_PX;
      const y = row * ATLAS_CELL_PX;
      session.cell(x, y, ATLAS_CELL_PX);
      mesh.geometry = variants[row]!.mesh;
      renderer.render(scene, bakeCamera(box, view));
    }
  }
  // One last render with nothing in the scene: it changes no pixel and makes the
  // renderer build the atlas's mip chain.
  mesh.geometry = variants[0]!.mesh;
  mesh.visible = false;
  rt.texture.generateMipmaps = true;
  session.fullViewport(ATLAS_CELL_PX * TREE_VIEWS, ATLAS_CELL_PX * rows);
  renderer.render(scene, bakeCamera(variants[0]!.mesh.boundingBox!, 0));
  session.end();
  return rt.texture;
}
