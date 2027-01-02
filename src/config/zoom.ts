/* zoom.ts - OAK4 Step G gameplay zoom (the "zoom in to a tree uses macro detail" half).
 * Purpose: the pixel rule reads camera.fov every frame, so narrowing the fov moves every detail
 * band outward and `macroSelect` grows the macro set automatically — no special case per tier.
 * Inputs: held key state. Outputs: a fov multiplier on the camera's base fov.
 * Invariants: one tunable object; the smoothing is exponential so 0.25 s is a time CONSTANT
 * (frame-rate independent), not a linear step. Neither the key nor the fov touches /play content.
 * How to change safely: edit ZOOM_V1 only; callers read the fields, never a literal. */
export const ZOOM_V1 = {
  /** the game's base vertical fov, degrees (App's unzoomed camera; pixel-rule inputs read it) */
  baseFovDeg: 70,
  /** hold this key to zoom; release returns to the base fov */
  key: 'KeyQ',
  /** zoomed vertical fov in degrees (70 -> 15 gives ~4.7x linear magnification) */
  fovDeg: 15,
  /** smoothing time constant in seconds (63% of the way in timeS) */
  timeS: 0.25
} as const;

/** What the view eases to while the key is up: 1, or the lens of a viewpoint (app/arrivalView.ts). */
export const ZOOM_REST = { k: 1 };

/** Nearer than this the lens has arrived: a last crawl nobody sees would have every view-dependent list rebuilt each frame. */
const ARRIVED = 2e-4;

/** Next eased multiplier toward the held target, frame-rate independent. cur/target in [0,1]. */
export function easeZoom(cur: number, held: boolean, dt: number): number {
  const target = held ? ZOOM_V1.fovDeg / 70 : ZOOM_REST.k;
  const k = 1 - Math.exp(-Math.max(0, dt) / ZOOM_V1.timeS);
  const next = cur + (target - cur) * k;
  return Math.abs(target - next) < ARRIVED ? target : next;
}
