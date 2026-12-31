/* tileRing.ts - shared tile-ring math for the streamed site fields.
 * Purpose: which 256 m tiles a streaming field must hold for a ring of
 * radius r around the camera - the plant fields (groundSystem) and the
 * tuft field (render/grass/tuftField.ts) were carrying identical copies.
 * Inputs: camera XZ, ring radius, tile size (all metres).
 * Outputs: tile keys "k:j" whose SQUARE intersects the ring (nearest-point
 * test, not centre: with a small ring the centre test dropped the very
 * tile the camera stands in - the PT.10e flower bug).
 * Invariants: pure, deterministic, key order stable (j outer, k inner).
 * How to change safely: both callers compare keys as sets; a change here
 * changes both fields' streaming together. */

/** Tiles whose tileM square intersects the ring of radius r at (camX, camZ). */
export function ringTilesFor(camX: number, camZ: number, r: number, tileM: number): string[] {
  if (r <= 0) return [];
  const k0i = Math.floor((camX - r) / tileM), k1i = Math.floor((camX + r) / tileM);
  const k0j = Math.floor((camZ - r) / tileM), k1j = Math.floor((camZ + r) / tileM);
  const out: string[] = [];
  const r2 = r * r;
  for (let j = k0j; j <= k1j; j++) for (let k = k0i; k <= k1i; k++) {
    const cx = (k + 0.5) * tileM, cz = (j + 0.5) * tileM;
    const dx = Math.max(0, Math.abs(cx - camX) - tileM / 2);
    const dz = Math.max(0, Math.abs(cz - camZ) - tileM / 2);
    if (dx * dx + dz * dz <= r2) out.push(`${k}:${j}`);
  }
  return out;
}
