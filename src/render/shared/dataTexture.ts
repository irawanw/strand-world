/* dataTexture.ts - the one way to configure a CPU-baked DataTexture.
 * Purpose: every CPU-baked tile (near ground tile, grass atlas, shore field,
 * stand-ins) wants the same thing: bilinear sampling, clamp at the edges, no
 * mip chain, and "upload me". Spelling it per call site drifted (one missing
 * clamp = a wrapped shore field); this is the single place.
 * Inputs: a fresh THREE.DataTexture.
 * Outputs: the same texture, configured, with needsUpdate set.
 * Invariants: generateMipmaps=false is explicit even though DataTexture
 * defaults to false - the setting is part of the contract, not the default.
 * How to change safely: only add settings every baked tile wants; per-tile
 * exceptions stay at the call site. */
import * as THREE from 'three';

/** Bilinear, clamp-to-edge, no mipmaps, marked for upload. */
export function configureBakedTile(t: THREE.DataTexture): THREE.DataTexture {
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
