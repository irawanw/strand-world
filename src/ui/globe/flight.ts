/* flight.ts - the picture over the game while the player flies to another place.
 * Purpose: owns the full-screen canvas, its worker and the two fades.
 * Inputs: both places, the name to show. Outputs: openFlight -> { covered, land(), close() }.
 * Invariants: the game keeps running below. `covered` and `land()` always settle (a clock stands behind the
 *   worker), so a journey cannot hang here. close() takes everything away.
 * How to change safely: the fade length is also the CSS transition of #flight (globeMap.css). */
import './globeMap.css';
import earthUrl from './earth.webp';
import type { GeoPoint } from '../../world/earth/place';
import type { FlightStart } from './flight.worker';

const FADE_MS = 700, START_MS = 4000, LAND_MS = 12_000;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface FlightPicture {
  /** The game can no longer be seen. */
  readonly covered: Promise<void>;
  /** The new place stands: come down, and fade into the game. */
  land(): Promise<void>;
  /** Give up: fade back to the game. */
  close(): Promise<void>;
}

export function openFlight(from: GeoPoint, to: GeoPoint, name: string): FlightPicture {
  const box = document.createElement('div'), canvas = document.createElement('canvas'), label = document.createElement('div');
  box.id = 'flight';
  label.textContent = name;
  box.append(canvas, label);
  document.body.appendChild(box);
  const ratio = Math.min(1.5, devicePixelRatio || 1), w = Math.round(innerWidth * ratio), h = Math.round(innerHeight * ratio);
  let worker: Worker | null = new Worker(new URL('./flight.worker.ts', import.meta.url), { type: 'module' });
  let drawn = (): void => undefined, there = (): void => undefined;
  const isDrawn = new Promise<void>((r) => { drawn = r; }), isThere = new Promise<void>((r) => { there = r; });
  worker.onmessage = (e: MessageEvent): void => { if (e.data === 'there') there(); else drawn(); };
  worker.onerror = (): void => { drawn(); there(); };
  canvas.width = w; canvas.height = h;
  const off = canvas.transferControlToOffscreen(), start: FlightStart = { canvas: off, w, h, earth: new URL(earthUrl, location.href).href, from, to };
  worker.postMessage(start, [off]);
  const close = async (): Promise<void> => {
    box.classList.remove('on');
    await wait(FADE_MS);
    worker?.terminate(); worker = null;
    box.remove();
  };
  return {
    covered: Promise.race([isDrawn, wait(START_MS)]).then(() => { box.classList.add('on'); return wait(FADE_MS); }),
    async land() {
      worker?.postMessage('ready');
      await Promise.race([isThere, wait(LAND_MS)]);
      await close();
    },
    close
  };
}
