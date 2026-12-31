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
import { DEM_V1 } from '../config/dem';
import { prepareDem, decodeDem, describeDem, type DemSource } from '../world/dem/demMap';

/** Fetch and decode the window, or null with a warning. Awaited once, in main. */
export async function loadDem(url: string = DEM_V1.url): Promise<DemSource | null> {
  if (!DEM_V1.enabled) return null;
  try {
    const t0 = performance.now();
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`dem: ${url} -> HTTP ${res.status}; running the procedural field`);
      return null;
    }
    // gullies deepened, drainage + gully built once here and carried in the bytes (prepareDem),
    // so no worker rebuilds them
    const bytes = prepareDem(await res.arrayBuffer());
    const map = decodeDem(bytes);
    const src: DemSource = { bytes, map, ms: performance.now() - t0 };
    console.info(`dem: ${describeDem(src)}`);
    return src;
  } catch (e) {
    console.warn(`dem: ${url} unreadable (${String(e)}); running the procedural field`);
    return null;
  }
}
