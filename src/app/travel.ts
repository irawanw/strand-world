/* travel.ts - takes the player to another place on Earth without a new page.
 * Purpose: rise, fly round the globe, come down somewhere else, while the ground, woods and plants of the new
 *   place are built below the picture.
 * Inputs: the App; a destination. Outputs: createTraveller -> { where(), go() }.
 * Time goes to the hour a viewpoint is known for, if it has one.
 * Invariants: a new place is laid far from every place before it in the frame (SPOTS), so each streaming
 *   system meets it as ground it has never seen and lets go of the old by distance. The home place always lies
 *   at 0, 0. When the place cannot be had nothing has changed and the player is put back where they stood.
 * How to change safely: a system that keeps something of a habitat answers System.renew. */
import type { App } from './App';
import { DEM_V1 } from '../config/dem';
import { addressOf, GLOBE_PLACES, type GlobePlace, type PlaceStand } from '../config/globePlaces';
import { PLAYER_V1 } from '../config/player';
import { applyPlaceLook } from '../render/terrain/placeLook';
import { openFlight } from '../ui/globe/flight';
import { writeCoordinates } from '../ui/globe/globeMath';
import { LiveGround } from '../world/earth/liveGround';
import { geoAt, type GeoPoint } from '../world/earth/place';
import { openGrove } from '../world/grove';
import { openStairs } from '../world/stairs';
import { famousNear } from '../world/earth/famous';
import { findStart } from '../world/earth/startSpot';
import { frameArrival } from './arrivalView';
import { moveGround } from './groundStream';

/** The baked window's name, before a journey changes it (app/loadDem.ts writes 'place' there). */
const homeWindow = DEM_V1.window;
/** Where new places lie in the frame, metres: multiples of the repeating 16 km maps, farther apart than any reach. */
const SPOTS = [{ x: 48_000, z: 0 }, { x: -48_000, z: 0 }] as const;
/** The climb before the globe and the descent after it: metres, seconds, how far down the camera looks. */
const AIR = { upM: 2600, upS: 1.6, downS: 4.2, pitch: -1.35 };
/** Longest wait for the ground around the new spot to be drawn, ms. */
const DRAWN_MS = 15_000;

export type Destination = GeoPoint & Partial<GlobePlace>;
export interface Traveller { where(): GeoPoint; go(to: Destination): Promise<void> }
interface Stand { x: number; y: number; z: number; yaw: number; pitch: number }

const smooth = (t: number): number => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Nothing the player presses reaches the game while they are carried. */
function holdKeys(): () => void {
  const stop = (e: Event): void => e.stopImmediatePropagation(), kinds = ['keydown', 'pointerdown', 'wheel'];
  for (const k of kinds) window.addEventListener(k, stop, { capture: true });
  return () => { for (const k of kinds) window.removeEventListener(k, stop, { capture: true }); };
}

export function createTraveller(app: App): Traveller {
  const g = app.dem instanceof LiveGround ? app.dem : null, cam = app.camera;
  /** A place a link opened stands where the baked home map belongs: then home is one more place, built from tiles elsewhere in the frame. */
  const baked = DEM_V1.window !== 'place';
  let busy = false, spot = 0;

  /** Put the walker and the camera somewhere, now. Weather, wind and time stay. */
  const place = (s: Stand): void => {
    cam.position.set(s.x, s.y, s.z);
    cam.rotation.set(s.pitch, s.yaw, 0);
    for (const sys of app.systems) sys.teleportPose?.();
  };

  /** Move the camera along `at` for `s` seconds. */
  const carry = (s: number, at: (u: number) => Stand): Promise<void> => new Promise((done) => {
    const t0 = performance.now(), step = (): void => {
      const u = Math.min(1, (performance.now() - t0) / 1000 / s);
      place(at(u));
      if (u < 1) requestAnimationFrame(step); else done();
    };
    step();
  });

  /** The spot to stand on, near frame point (ox, oz). */
  function standAt(to: Destination, ox: number, oz: number): Stand {
    const s: PlaceStand = to.stand ?? findStart((x, z) => app.ground.heightAt(ox + x, oz + z)) ?? { x: 0, z: 0, yaw: 0 };
    return { x: ox + s.x, y: app.ground.heightAt(ox + s.x, oz + s.z) + PLAYER_V1.eyeM, z: oz + s.z, yaw: s.yaw, pitch: s.pitch ?? 0 };
  }

  /** Swap the world below the picture; returns where the player will stand. */
  async function build(to: Destination, landed: Promise<void>): Promise<Stand> {
    const home = to.home && baked, o = home ? { x: 0, z: 0 } : SPOTS[spot++ % SPOTS.length]!;
    const bytes = home ? await fetch(DEM_V1.url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); }) : undefined;
    let stand: Stand = { x: o.x, y: 0, z: o.z, yaw: 0, pitch: 0 };
    await moveGround(g!, home ? to : geoAt(to, -o.x, -o.z), { cx: o.x + (to.stand?.x ?? 0), cz: o.z + (to.stand?.z ?? 0) }, bytes, () => {
      DEM_V1.window = home ? homeWindow : 'place';
      const near = famousNear(to), here = { name: near?.name, x: o.x + (near?.x ?? 0), z: o.z + (near?.z ?? 0) };
      openStairs(here.name, here);
      openGrove(here.name, here);
      stand = standAt(to, o.x, o.z);
      place(stand);
      if (to.stand?.hour !== undefined) app.params.timeOfDay = to.stand.hour / 24;
      frameArrival(to.stand?.fovDeg);
      applyPlaceLook(g!.map, stand.y, here);
    });
    await Promise.all(app.systems.map((s) => s.renew?.(landed)));
    const until = performance.now() + DRAWN_MS;
    for (let still = 0; still < 5 && performance.now() < until; await wait(200))
      still = app.params.inFlight + app.params.pendingUploads === 0 ? still + 1 : 0;
    return stand;
  }

  async function go(to: Destination): Promise<void> {
    if (!g || busy) return;
    busy = true;
    let down = (): void => undefined;
    const landed = new Promise<void>((r) => { down = r; });
    const free = holdKeys(), p = cam.position, old: Stand = { x: p.x, y: p.y, z: p.z, yaw: cam.rotation.y, pitch: cam.rotation.x };
    const over = (s: Stand, u: number): Stand => // u: 0 on the ground, 1 high above it, looking down with north up
      ({ ...s, y: s.y + AIR.upM * u, yaw: s.yaw + turn(s.yaw, 0) * u, pitch: s.pitch + (AIR.pitch - s.pitch) * smooth(u * 1.6) });
    const picture = openFlight(traveller.where(), to, to.name ?? writeCoordinates(to));
    try {
      await Promise.all([carry(AIR.upS, (t) => over(old, t * t)), picture.covered]);
      const stand = await build(to, landed);
      place(over(stand, 1));
      await wait(300);
      await picture.land();
      await carry(AIR.downS, (t) => over(stand, (1 - t) ** 3));
      history.replaceState(history.state, '', location.pathname + addressOf(to));
    } catch (e) {
      console.warn(`journey to ${writeCoordinates(to)}: ${String(e)}`);
      place(old);
      await picture.close();
    } finally { free(); down(); busy = false; }
  }

  const traveller: Traveller = {
    where: () => g ? geoAt({ lon: g.map.header.lon, lat: g.map.header.lat }, cam.position.x, cam.position.z) : GLOBE_PLACES[0]!,
    go
  };
  return traveller;
}
