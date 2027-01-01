/* groundStream.ts - keeps the ground window around the player.
 * Purpose: open the first ground, then ask the ground worker for the next window before the player gets near
 *   the border of this one.
 * Inputs: the anchor, baked bytes (home) or tiles; the camera each frame. Outputs: openGround, moveGround (another place), a System.
 * Invariants: the anchor is the live window's own (its header). Nothing here blocks a frame: building, decoding and copying happen in the worker. A window that
 *   cannot be had (no network) leaves the present one in place and is asked for again after RETRY_MS.
 * How to change safely: slide distances are in world/earth/groundWindow.ts centreFor. */
import type { System } from './systems';
import type { FarAsk, GroundAsk, GroundReply, SunAsk } from '../workers/ground.worker';
import type { DemSource } from '../world/dem/demMap';
import { GRASS_V1 } from '../config/grass';
import { SCATTER_V1 } from '../config/scatter';
import { WORLD_REACH } from '../lod/worldReach';
import { centreFor, fineCovers, type Centre } from '../world/earth/groundWindow';
import { LiveGround } from '../world/earth/liveGround';
import { U } from '../render/shared/uniforms';
import { hideFar, showFar, showRills, showShade } from '../render/tsl/landLookTsl';
import type { Sun } from '../world/earth/sunShade';
import type { GeoPoint } from '../world/earth/place';

const RETRY_MS = 10_000;
/** By then every worker that places rocks and grass has read a new window, ms. */
const WORKERS_READ_MS = 2500;
let worker: Worker | null = null, nextId = 1;
const waiting = new Map<number, { ok: (r: GroundReply) => void; no: (e: Error) => void }>();

const sunNow = (): Sun => { const s = U.uKeyDir.value; return [s.x, s.y, s.z]; };
/** The shade of the hills is worked out again when the light has turned this far (cosine: 0.6 degrees). */
const TURNED = 0.999945;

function ask(a: Omit<GroundAsk, 'id'> | Omit<SunAsk, 'id'> | Omit<FarAsk, 'id'>): Promise<GroundReply> {
  if (!worker) {
    worker = new Worker(new URL('../workers/ground.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent): void => {
      const r = ev.data as GroundReply, w = waiting.get(r.id);
      waiting.delete(r.id);
      if (r.error) w?.no(new Error(r.error)); else w?.ok(r);
    };
    worker.onerror = (e): void => { for (const w of waiting.values()) w.no(new Error(e.message)); waiting.clear(); };
  }
  const id = nextId++;
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ ...a, id }, 'bytes' in a && a.bytes ? [a.bytes] : []); });
}

/** The first window of a place: only the ground near `c` is finished; the System asks for the rest at once. */
function firstAsk(anchor: GeoPoint, c: Centre, bytes?: ArrayBuffer): Omit<GroundAsk, 'id'> {
  const zero = { cx: 0, cz: 0 };
  return { anchor, sun: sunNow(), fine: centreFor(zero, c.cx, c.cz, false), wide: centreFor(zero, c.cx, c.cz, true),
    ...(bytes ? { bytes } : { first: { x: c.cx, z: c.cz } }) };
}

/** The ground around frame point `c`: opened from baked bytes, or built from tiles. */
export async function openGround(anchor: GeoPoint, c: Centre, bytes?: ArrayBuffer): Promise<LiveGround> {
  const t0 = performance.now();
  const r = await ask(firstAsk(anchor, c, bytes));
  return new LiveGround(r.parts!, r.blob!, performance.now() - t0);
}

/** Journeys on their way, and all of them so far. */
let journeys = 0, legs = 0;

/**
 * Put the ground of another place under every reader: `c` in the frame of the new `anchor` (`bytes`: a baked
 * window to open instead). `arrive` runs in the same step as the swap and must put the camera there; until
 * then the old ground stands. Rejects, with nothing changed, when the place cannot be had.
 */
export async function moveGround(g: LiveGround, anchor: GeoPoint, c: Centre, bytes: ArrayBuffer | undefined, arrive: () => void): Promise<void> {
  journeys++;
  try {
    const r = await ask(firstAsk(anchor, c, bytes));
    legs++;
    g.slide(r.parts!, r.blob!);
    arrive();
    setTimeout(placeAgain, WORKERS_READ_MS);
  } finally { journeys--; }
}
function placeAgain(): void { SCATTER_V1.resampleGen++; GRASS_V1.resampleGen++; }

export function createGroundStream(camera: { position: { x: number; z: number } }, dem: DemSource | null): System {
  const g = dem instanceof LiveGround ? dem : null;
  let busy = false, notBefore = 0, shading = false, shadeOf: Uint8Array | null = null, shadeSun: Sun = [0, 0, 0];
  let farAt: Centre | null = null, farLeg = -1, farBusy = false, farNotBefore = 0;
  /** Keeps the hills' shade true to the sun; a window other than the first arrives with its own. */
  const shade = (): void => {
    const r = g?.map.land?.rills, s = sunNow();
    if (!r || shading || (shadeOf === r.cells && s[0] * shadeSun[0] + s[1] * shadeSun[1] + s[2] * shadeSun[2] > TURNED)) return;
    shading = true;
    ask({ only: 'sun', sun: s }).then((a) => {
      if (g?.map.land?.rills?.cells !== r.cells) return; // another window came in between
      shadeOf = r.cells; shadeSun = s;
      if (a.picture) showShade(a.picture);
      if (a.far && farAt && farLeg === legs) showFar(a.far, farAt);
    }, (e: unknown) => { shadeOf = r.cells; shadeSun = s; console.warn(`[ground] no hill shade: ${String(e)}`); }).finally(() => { shading = false; });
  };
  /** Gullies for the mountains on the horizon, once the near ground is whole. */
  const far = (d: LiveGround): void => {
    if (farLeg !== legs && farAt) { hideFar(); farAt = null; }
    const { lon, lat } = d.map.header, at = d.wideAt, leg = legs;
    if (farBusy || d.at.cut || performance.now() < farNotBefore || (farAt && farAt.cx === at.cx && farAt.cz === at.cz)) return;
    farBusy = true;
    ask({ only: 'far', anchor: { lon, lat }, wide: { cx: at.cx, cz: at.cz }, sun: sunNow() }).then((r) => {
      if (leg !== legs) return;
      farAt = at; farLeg = leg;
      if (r.far) showFar(r.far, at);
      console.info(`[ground] far gullies at ${at.cx}, ${at.cz} m in ${r.ms!.toFixed(0)} ms`);
    }, (e: unknown) => { farNotBefore = performance.now() + RETRY_MS; console.warn(`[ground] no far gullies: ${String(e)}`); })
      .finally(() => { farBusy = false; });
  };
  return {
    name: 'ground',
    update(): void {
      showRills(dem?.map ?? null, camera.position);
      if (!g || journeys > 0) return;
      if (busy) return;
      shade(); // asked before a new window is, so the worker still holds this one
      const { x, z } = camera.position, fine = centreFor(g.at, x, z, false), wide = centreFor(g.wideAt, x, z, true);
      if (fine === g.at && wide === g.wideAt && !g.at.cut) { far(g); return; } // the ground underfoot comes before the horizon
      if (performance.now() < notBefore) return;
      busy = true;
      const { lon, lat } = g.map.header, leg = legs;
      ask({ anchor: { lon, lat }, sun: sunNow(), fine: { cx: fine.cx, cz: fine.cz }, wide }).then((r) => {
        if (leg !== legs) return; // the player has left for another place
        const R = WORLD_REACH.rocks, stood = camera.position;
        const rough = !fineCovers(g.at, stood.x - R, stood.z - R, 2 * R);
        g.slide(r.parts!, r.blob!);
        // rocks and grass placed before the fine ground reached them (a jump, a slow network) are placed again
        if (rough) setTimeout(placeAgain, WORKERS_READ_MS);
        console.info(`[ground] window at ${fine.cx}, ${fine.cz} m in ${r.ms!.toFixed(0)} ms`);
      }, (e: unknown) => {
        notBefore = performance.now() + RETRY_MS;
        console.warn(`[ground] next window failed, keeping this one: ${String(e)}`);
      }).finally(() => { busy = false; });
    },
    dispose(): void { worker?.terminate(); worker = null; waiting.clear(); }
  };
}
