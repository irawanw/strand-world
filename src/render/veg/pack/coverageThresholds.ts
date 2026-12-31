/* coverageThresholds.ts - per-mip alpha cut that keeps the impostor's leaf coverage constant.
 * Purpose: GPU mips box-average alpha, so a fixed cut (0.5) thins a far crown into dots and sky
 *   holes. Castano ("Computing Alpha Mipmaps"): measure the covered fraction at mip 0, then for
 *   every mip find the cut a_L with the SAME covered fraction (bisection). The runtime cuts mip L
 *   at a_L instead of scaling the stored alpha (same result, no custom mip upload).
 * Inputs: RGBA8 atlas bytes, width/height (power-of-two cells keep 2x2 boxes inside one view),
 *   the mip-0 reference cut, the number of levels. Output: number[levels], [0] = ref.
 * Invariants: pure; the 2x2 box average is the filter the GPU mip generator uses. */
export function coverageThresholds(px: Uint8Array, width: number, height: number,
  ref: number, levels: number): number[] {
  let w = width, h = height;
  let a = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3]! / 255;
  const covered = (arr: Float32Array, cut: number): number => {
    let c = 0;
    for (let i = 0; i < arr.length; i++) if (arr[i]! > cut) c++;
    return c / arr.length;
  };
  const target = covered(a, ref), out = [ref];
  for (let l = 1; l < levels; l++) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), next = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const x0 = Math.min(w - 1, 2 * x), x1 = Math.min(w - 1, 2 * x + 1), y0 = Math.min(h - 1, 2 * y), y1 = Math.min(h - 1, 2 * y + 1);
      next[y * nw + x] = (a[y0 * w + x0]! + a[y0 * w + x1]! + a[y1 * w + x0]! + a[y1 * w + x1]!) / 4;
    }
    a = next; w = nw; h = nh;
    // The reference cut already keeps coverage (solid areas): keep it. Otherwise the LARGEST cut
    // whose coverage is not below mip 0's - never thinner, so no dots and no new sky holes.
    if (Math.abs(covered(a, ref) - target) <= 0.01 * target) { out.push(ref); continue; }
    let lo = 0, hi = 1;
    for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; if (covered(a, mid) >= target) lo = mid; else hi = mid; }
    out.push(Math.floor(lo * 1e4) / 1e4);
  }
  return out;
}
