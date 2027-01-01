/* arrivalView.ts - a scouted viewpoint keeps the lens of its photo until the player walks off.
 * Purpose: the picture a place is known for, framed the same. Inputs: the stand's lens. Outputs: frameArrival.
 * Invariants: the first step eases back to the game's own view and it stays there.
 * How to change safely: the lens goes through ZOOM_REST (config/zoom.ts), the one value the zoom eases to. */
import { ZOOM_REST, ZOOM_V1 } from '../config/zoom';

const WALK = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
const leave = (e: KeyboardEvent): void => { if (WALK.has(e.code)) frameArrival(undefined); };

export function frameArrival(fovDeg: number | undefined): void {
  ZOOM_REST.k = fovDeg === undefined ? 1 : fovDeg / ZOOM_V1.baseFovDeg;
  window.removeEventListener('keydown', leave);
  if (fovDeg !== undefined) window.addEventListener('keydown', leave);
}
