/* scatterSwitches.ts - the stream switches every cell stream reads per frame.

 * `globals()` in render/scatter/cellStream.ts returns this shape; the GUI edits
 * `SCATTER_V1` in place, so the stream re-reads these instead of caching them.
 * `ScatterTuning` (config/scatter.ts) extends this with the per-kind LOOK knobs
 * the stream never reads - keeping the two apart is what lets a future per-kind
 * override hand the stream just the switches.
 * How to change safely: every added field must exist on `SCATTER_V1` (it is the
 * only implementation) and be read per frame, not snapshotted. */
export interface ScatterSwitches {
  /** Debug: bump to drop every cached cell and regenerate (density edits). */
  resampleGen: number;
  /** Master switch (the GUI's off button; `?veg=test` still needs the system). */
  enabled: boolean;
  /** `?veg=test`: generate inside this radius of the pose only (the 60 m patch
   * the review eye-checks), with the full draw distance for the far rocks. */
  testPatchM: number;
  /** The radius (m) the shot harness waits for before it opens the shutter: every
   * cell in this ring exists, so the frame's NEAR ground is complete. The far
   * field keeps streaming behind it - invisible at 200 m - which keeps a
   * SwiftShader shot run from waiting ten minutes on cells nobody can see. */
  settleM: number;
  /** Rebuild the instance buffers when the camera has moved this far (m) or
   * turned this many degrees since the last rebuild. */
  rebuildDistM: number;
  rebuildTurnDeg: number;
}
