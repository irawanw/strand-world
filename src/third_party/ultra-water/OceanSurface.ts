/* OceanSurface.ts - vendored: the camera-centred polar sea grid.
 * Source: https://github.com/ReactJSSDK/ultra-water (MIT) - src/water/OceanSurface.js
 * at the pin recorded in THIRD_PARTY_NOTICES.md, lines 1-42 (`buildGrid`) and the
 * grid constants at lines 7-11. Copied by hand (plan instruction: "same
 * exact port"); the fragment half of that file (shore breakers, swash, refraction,
 * SSS, glint) arrives with a later port and is NOT here yet.
 * What this file keeps from the reference, verbatim: the ring layout (geometric
 * radii so cells stay square), the fan + ring strip index topology, the coarse-grid
 * half-density switch, and the `SKIRT` ring that closes the horizon.
 * What is adapted (glue only): TypeScript types, the constants are exported so
 * `render/water/waterSurface.ts` can publish `uCellStep`/`uGridScale` and pick the
 * grid, and the geometry gets a `uv`-free layout on purpose - the shaders index the
 * cascade textures by WORLD XZ (`xz / uLength`), never by a per-vertex uv, so the
 * grid may be re-centred every frame without swimming the waves. STRAND's second
 * deviation (the "sea draw distance 0.5R" rule): `buildGrid` stops the
 * fine ladder at a caller-given `waveOuterM` and hands the rest to a coarse tail
 * (`TAIL_RATIO`), because the reference spends ~40% of the grid's triangles on rings
 * where a wave is sub-pixel.
 * Invariants: vertex 0 is the centre (the camera's own position), every other ring
 * is `angular` vertices at one radius, the radii are monotone, and the last radius is
 * the skirt. The position attribute is in LOCAL metres around the camera; the vertex
 * shader adds `cameraPosition.xz`, so the mesh's world matrix stays identity. Past
 * `waveOuterM` the vertex shader's band-limit must use `TAIL_STEP`, not the fine
 * ladder's `uCellStep`, or the far sea is shaded with waves the grid cannot carry.
 * How to change safely: `ANGULAR` and the ring ratio `q = 1 + 2*PI/ANGULAR` are
 * coupled - q is what makes a cell's arc length ~ its radial step (square cells).
 * Changing one without the other produces long thin triangles near the camera. The
 * triangle count is ~2 * rings * angular: 384 gives ~383 k triangles, 192 ~96 k. */
import * as THREE from 'three';

/** Vertices per ring at full density (the reference's value). */
export const ANGULAR = 384;
/** Camera height (m) above which the half-density grid is used: waves up there are
 * sub-pixel, so the vertex budget belongs near the waterline. */
export const HIGH_CAMERA_M = 60;
/** Innermost ring radius, metres, scaled by camera height in the shader. */
export const INNER = 1;
/** Outermost wave ring, metres; one flat skirt ring follows it. */
export const OUTER = 3000;
/** Skirt radius, metres: past the far plane, so the sea has no visible edge. */
export const SKIRT = 60000;
/** Ratio of the COARSE tail ladder that carries the grid from `waveOuterM` to `OUTER`
 * (the 0.5R draw-distance deviation). The reference runs one geometric ladder at q =
 * 1 + 2*PI/ANGULAR all the way to 3 km, which spends ~40% of the grid's triangles on
 * rings where a wave is sub-pixel; the tail keeps the horizon closed at 1.35x per
 * ring. `TAIL_STEP` is what the vertex shader's band-limit must use out there. */
export const TAIL_RATIO = 1.35;
/** One tail ring step as a fraction of its radius: `r * TAIL_STEP` metres, the tail's
 * twin of `cellStep(angular)` for the fine ladder. */
export const TAIL_STEP = Math.log(TAIL_RATIO);

/** The reference's grid builder (OceanSurface.js:14-42) with the fine ladder capped at
 * `waveOuterM` and a coarse `TAIL_RATIO` tail to `OUTER`; see the header. */
export function buildGrid(angular: number, waveOuterM: number): THREE.BufferGeometry {
  const q = 1 + (2 * Math.PI) / angular;

  const radii: number[] = [];
  // a few coarser-ratio rings inside INNER so the surface right at the lens isn't one
  // flat fan when the camera sits on the waterline
  for (let r = INNER / 16; r < INNER * 0.99; r *= 1.12) radii.push(r);
  // the fine ladder: square cells, so waves out to `waveOuterM` get their own vertices
  for (let r = INNER; r < Math.min(waveOuterM, OUTER); r *= q) radii.push(r);
  // the coarse tail: fewer rings, and the shader band-limits it by TAIL_STEP
  for (let r = Math.max(waveOuterM, INNER) * TAIL_RATIO; r < OUTER; r *= TAIL_RATIO)
    radii.push(r);
  radii.push(SKIRT);
  const verts = new Float32Array((1 + radii.length * angular) * 3);
  let v = 3; // vertex 0 = centre
  for (const r of radii) {
    for (let a = 0; a < angular; a++) {
      const t = (a / angular) * Math.PI * 2;
      verts[v++] = Math.cos(t) * r;
      verts[v++] = 0;
      verts[v++] = Math.sin(t) * r;
    }
  }
  const idx: number[] = [];
  for (let a = 0; a < angular; a++) idx.push(0, 1 + ((a + 1) % angular), 1 + a);
  for (let ring = 0; ring < radii.length - 1; ring++) {
    const i0 = 1 + ring * angular,
      i1 = i0 + angular;
    for (let a = 0; a < angular; a++) {
      const b = (a + 1) % angular;
      idx.push(i0 + a, i0 + b, i1 + a, i0 + b, i1 + b, i1 + a);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return geo;
}

/** The lattice pitch the shader needs for its band-limit: one ring step is
 * `2*PI/angular` radians of the ring radius, so `cell = r * uCellStep` metres. */
export function cellStep(angular: number): number {
  return (2 * Math.PI) / angular;
}
