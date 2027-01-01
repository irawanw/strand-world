/* seaPassHidden.ts - what the two offscreen sea passes may draw (cost, PF1b).
 * Purpose: `render/water/sceneBuffers.ts` re-renders the frustum twice per frame
 * (refraction under the surface, the mirrored coastline above it) at 0.35 of the
 * canvas. Measured on the 3060, 1080p high, 11-01 21:00: each pass costs 12.5-15.6 ms
 * of CPU at the coast, i.e. MORE than the main frame's own 13.8 ms draw, and dropping
 * the target resolution from 0.5 to 0.35 bought only 0.8 ms - the passes are
 * GEOMETRY-bound, not pixel-bound. So the content list is the cost, and this file owns
 * it. Three tiers, registered by the system that owns the root:
 *   `subTexel`  grass, moss tufts, bushes, rain: at 0.35 a tuft is under one texel, so
 *               drawing them changes nothing visible. NEVER in a pass.
 *   `opaque`    rocks, trees, palms: the stuff a mirror is judged on (
 *               21:20: "mirror content must still read - hills + palms"). Drawn by the
 *               REFLECTION pass of the `opaqueOnly` content only - see `hiddenTiersFor`
 *               for the measured reason it stays out of the seabed buffer.
 *   `sky`       the sky dome. In a pass only for the `full` (legacy) content: `water.frag`
 *               already paints the analytic sky, clouds included, into both buffers
 *               wherever the pass left a hole (`uReflection` is premultiplied and
 *               composited with `refl*(1-a)+rgb`; the refraction branch tests the depth
 *               buffer's far plane), so rasterising a full-screen raymarched dome into a
 *               0.35 target buys nothing.
 * Inputs: any Object3D root, registered once at system init. Outputs: the hide list for
 * ONE pass, which the water system appends to its own (the sea's own mesh, which must
 * never appear in its own buffers), selected by `WATER_V1.passesContent`.
 * Invariants: registration is idempotent and a root has exactly ONE tier (re-registering
 * with another tier moves it, it does not duplicate); the main frame is never affected,
 * because the visibility flip happens inside the two offscreen renders and is restored
 * after. The tier -> hide-list map is pure (`hiddenTiersFor`) and unit-tested, because
 * it is what decides whether palms appear in the mirror.
 * How to change safely: register a GROUP, not the per-patch meshes - the passes flip one
 * flag, and a system that swaps meshes inside the group keeps working. A system that
 * needs the surface to refract it (a boat hull, a pier) must stay out of here. */
import type * as THREE from 'three';
import type { SeaPassContent } from '../../config/waterPasses';

/** See the header. `subTexel` is the default tier for a new registration. */
export type SeaPassTier = 'subTexel' | 'opaque' | 'sky';

/** Which pass is being assembled: the two buffers hold different things, so the tiers
 * they may draw differ (see `hiddenTiersFor`). */
export type SeaPass = 'refraction' | 'reflection';

/** The tiers each (content, pass) pair drops. Pure: pinned by seaPassHidden.test.ts.
 *
 * The asymmetry between the two passes is the measured one, not a style choice. The
 * refraction buffer is what the sea absorbs LIGHT THROUGH - the shader samples the bed
 * under the surface and turns the water column into Beer-Lambert transmission, so that
 * buffer is the seabed. The reflection buffer is what the sea MIRRORS - the hills, the
 * boulders and the palms above the water line, i.e. exactly the content the agreed * gate names. The scatter streams pack every instance within their draw ring and set
 * `frustumCulled = false` (one instanced draw per variant, so three cannot cull the
 * instances a second camera does not see), which means a pass that allows the scatter
 * re-draws the WHOLE ring: measured on the 3060 (1080p high, pose sea_shore, 11-01
 * 21:20) the refraction pass went 1.7 -> 14.3 ms of CPU for pixels that are bed. So
 * `opaqueOnly` gives the scatter to the mirror and not to the seabed. */
export function hiddenTiersFor(content: SeaPassContent, pass: SeaPass): readonly SeaPassTier[] {
  switch (content) {
    case 'full':
      // The baseline: no vegetation, no scatter, but the dome paints the sky.
      return ['subTexel', 'opaque'];
    case 'opaqueOnly':
      // The approved set: rocks/trees/palms in the MIRROR only; the dome and the
      // sub-texel green go from both.
      return pass === 'refraction' ? ['subTexel', 'sky', 'opaque'] : ['subTexel', 'sky'];
    case 'bare':
      // Terrain only: the floor against which the dome and the scatter are priced.
      return ['subTexel', 'opaque', 'sky'];
  }
}

const registered: { obj: THREE.Object3D; tier: SeaPassTier }[] = [];
let version = 0;
/** Goes up whenever the lists of seaPassHidden() change. */
export const seaPassVersion = (): number => version;

/** Take this subtree out of the passes of the tier listed. Idempotent; re-registering a
 * root with a new tier MOVES it rather than adding a second entry (a duplicate would
 * leave it hidden under a content that is supposed to draw it). */
export function hideFromSeaPass(obj: THREE.Object3D, tier: SeaPassTier = 'subTexel'): void {
  const found = registered.find((e) => e.obj === obj);
  version++;
  if (found) { found.tier = tier; return; }
  const entry = { obj, tier };
  registered.push(entry);
  // out of the scene = out of the list (a habitat the player left must not be kept alive by it)
  obj.addEventListener?.('removed', () => { const i = registered.indexOf(entry); if (i >= 0) registered.splice(i, 1); version++; });
  obj.addEventListener?.('added', () => { if (!registered.includes(entry)) registered.push(entry); version++; });
}

/** The objects this pass must hide for this content (read-only view; the water system
 * copies it into its own hide array). */
export function seaPassHidden(content: SeaPassContent, pass: SeaPass): readonly THREE.Object3D[] {
  const hidden = new Set(hiddenTiersFor(content, pass));
  return registered.filter((e) => hidden.has(e.tier)).map((e) => e.obj);
}

/** A stream whose instanced draws can be shortened for the duration of one pass (PF1b).
 * `null` restores the full packed set. The mirrored pass camera shares the MAIN camera's
 * XZ (it is reflected about the sea plane, so only Y flips), which is why a stream can
 * answer with a distance from its own camera position. */
export interface SeaPassReach {
  setSeaPassReach(radiusM: number | null): void;
}

const reachables: SeaPassReach[] = [];

/** Let this stream's draws be shortened while a sea pass renders. Idempotent; the cell
 * streams register themselves next to their tier, so a `subTexel` stream is registered but
 * never asked (it is hidden from both passes anyway). */
export function registerSeaPassReach(r: SeaPassReach): void {
  if (!reachables.includes(r)) reachables.push(r);
}

/** Draw only what lies within `radiusM` of the camera, or restore the full set (`null`).
 * This must wrap ONE pass render and nothing else: leaving it set would thin the main
 * frame, and the main frame is the image the player sees. */
export function applySeaPassReach(radiusM: number | null): void {
  for (const r of reachables) r.setSeaPassReach(radiusM);
}

/** A per-frame hide list for one pass: things whose visibility depends on the frame (a
 * terrain tile is or is not under the sea). Appends to `out`; must not change visibility
 * itself (the pass hides and restores). */
export type SeaPassDynamicHide = (pass: SeaPass, seaLevelM: number, out: THREE.Object3D[]) => void;
const dynamicHides: SeaPassDynamicHide[] = [];

/** Register a per-frame hide provider (idempotent). */
export function registerSeaPassDynamicHide(f: SeaPassDynamicHide): void {
  if (!dynamicHides.includes(f)) dynamicHides.push(f);
}

/** Append every provider's objects for this pass to `out`. */
export function collectSeaPassDynamicHide(pass: SeaPass, seaLevelM: number, out: THREE.Object3D[]): void {
  for (const f of dynamicHides) f(pass, seaLevelM, out);
}

/** Test seam: forget every registration (the registry is module-global, like the scene
 * it refers to). */
export function clearSeaPassRegistry(): void {
  registered.length = 0;
  version++;
  reachables.length = 0;
  dynamicHides.length = 0;
}
