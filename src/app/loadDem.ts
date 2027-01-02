/* loadDem.ts - the DEM boot step: read the real elevation window before anything
 * touches the ground.
 *
 * Purpose: `public/dem/<id>.sdem` (the output of tools/bake_dem.mjs, same-origin,
 * so the COOP/COEP headers stay satisfiable) is the elevation the world is built
 * on: the macro bake, the material bake, every chunk bake and the walk surface
 * mix it in. It must exist BEFORE the first bake, which is why it is a boot step
 * in main.ts and not a System: a system's init() runs after the pools are built,
 * and a worker cannot be handed the window after its first task (the message
 * order is what makes it race-free - see workers/demChannel.ts).
 *
 * Inputs: config/dem.DEM_V1.url. Outputs: `DemSource` - the raw bytes (the
 * workers get exactly these, once each) plus the decoded map for the main thread.
 *
 * Invariants: returns null on ANY failure (missing file, bad magic, truncated
 * grid) after one console warning, and the app then builds the pure procedural
 * field - the pre-T1 world. It never throws: a missing asset must not blank the
 * page, and `npm run shots` must still produce images. The bytes are kept on
 * purpose; re-fetching them per pool would cost three fetches for one file.
 *
 * How to change safely: keep the URL same-origin (AGENTS: no CDN). If the file
 * grows past a few MB, stream it with a fetch reader and drive the #loader label
 * (app/loading.ts) from the byte count - the startup budget is 8 s to first frame. */
import { pageSearch } from '../core/pageSearch';
import { DEM_V1 } from '../config/dem';
import { standNear } from '../config/globePlaces';
import { describeDem, type DemSource } from '../world/dem/demMap';
import { centreFor, type Centre } from '../world/earth/groundWindow';
import type { LiveGround } from '../world/earth/liveGround';
import { placeFromQuery, type GeoPoint } from '../world/earth/place';
import { openGround } from './groundStream';

/** Where a link puts the camera, frame metres; null when it names no place. */
function openAt(search: string): Centre | null {
  const [x, z] = (new URLSearchParams(search).get('cam') ?? '').split(',').map(Number);
  return x !== undefined && z !== undefined && Number.isFinite(x + z) ? { cx: x, cz: z } : null;
}

/** The ground of `?at=lat,lon`; null (= the home map) without one or when it cannot be had. */
async function placeGround(p: GeoPoint | null, cam: Centre | null): Promise<LiveGround | null> {
  if (!p) return null;
  // finished first where the player will stand, or the ground there is made, planted and made again
  const stand = standNear(p), at = cam ?? (stand && { cx: stand.x, cz: stand.z });
  try {
    const g = await openGround(p, at ?? { cx: 0, cz: 0 });
    DEM_V1.window = 'place'; // names no surveyed wood map (woodMapUrl.ts): woods grow by the height rule
    return g;
  } catch (e) {
    console.warn(`place ${p.lat},${p.lon}: ${String(e)}; starting at the home map`);
    return null;
  }
}

/** The home map: its baked window (tools/bake_ground.mjs, around the start), then the one around `at` when a link starts elsewhere. */
async function homeGround(url: string, at: Centre | null): Promise<LiveGround> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const home = await openGround({ lon: 0, lat: 0 }, { cx: 0, cz: 0 }, await res.arrayBuffer());
  const { lon, lat } = home.map.header;
  if (!at || centreFor(home.at, at.cx, at.cz, false) === home.at) return home;
  return openGround({ lon, lat }, at).catch((e: unknown) => { console.warn(`dem: ${String(e)}; opening the home window`); return home; });
}

/** The first ground window, or null with a warning. Awaited once, in main. */
export async function loadDem(url: string = DEM_V1.url): Promise<DemSource | null> {
  if (!DEM_V1.enabled) return null;
  try {
    const at = openAt(pageSearch());
    const src = await placeGround(placeFromQuery(pageSearch()), at) ?? await homeGround(url, at);
    console.info(`dem: ${describeDem(src)}`);
    return src;
  } catch (e) {
    console.warn(`dem: ${url} unreadable (${String(e)}); running the procedural field`);
    return null;
  }
}
