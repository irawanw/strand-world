/* macroSelect.ts - step G's camera-driven macro leaf set (no zoom-key decision needed).
 * Purpose: replace the fixed 0.75 m sphere with a projected-size test. A leaf is a macro
 * close-up if it covers at least `minPx` pixels, so zooming in (a narrower fov) automatically
 * grows the set and a 4K screen grows it too — no hand-tuned distance per camera.
 * Inputs: leaf centres/sizes, camera, fov, drawing-buffer height, world scale.
 * Outputs: indices of the qualifying leaves, largest-projected first, capped.
 * Invariants: pure, deterministic; only leaves in front of the camera qualify; the cap keeps
 *   the rebuild bounded. The caller rebuilds at most one macro geometry per frame.
 * How to change safely: tune the pixel threshold and cap here; keep the order (nearest first)
 *   because the cap keeps a prefix. */
export interface MacroLeaf {
  p: readonly [number, number, number];
  size: number;
}

/** Metres per pixel at one metre of distance (the pixel rule's projection). */
function metresPerPixelAt1M(fovDeg: number, screenH: number): number {
  return (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, screenH);
}

/** Projected diameter in pixels of a leaf of `sizeM` at distance `d`. */
export function projectedPx(sizeM: number, d: number, fovDeg: number, screenH: number): number {
  if (d <= 0) return 0;
  return sizeM / (d * metresPerPixelAt1M(fovDeg, screenH));
}

/** Indices of the leaves at least `minPx` across, biggest first, at most `cap`.
 *  `scale` converts leaf size from tree-local to world metres. */
export function selectMacroLeaves(
  leaves: readonly MacroLeaf[],
  cam: readonly [number, number, number],
  fovDeg: number,
  screenH: number,
  scale: number,
  minPx = 150,
  cap = 3000
): number[] {
  const mpp = metresPerPixelAt1M(fovDeg, screenH);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < leaves.length; i++) {
    const l = leaves[i]!;
    const dx = l.p[0] - cam[0], dy = l.p[1] - cam[1], dz = l.p[2] - cam[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d <= 0) continue;
    const dist = Math.sqrt(d);
    if (l.size * scale / (dist * mpp) >= minPx) out.push([i, dist]);
  }
  out.sort((a, b) => a[1]! - b[1]!);
  return out.slice(0, cap).map((e) => e[0]!);
}
