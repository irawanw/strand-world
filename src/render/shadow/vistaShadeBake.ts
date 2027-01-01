/* vistaShadeBake.ts - wide crown shade under the near far-shade map.
 * Purpose: the near map (farShadeMap) covers 2 km; without this one, crowns beyond it had no shade until
 *   the square jumped onto them. This map covers the whole forest round the player (16384 m, 4 m a texel);
 *   farShadeMap samples it outside the near square and across a wide band inside it (vistaShade.blend).
 * Inputs: ShadeFeed (the forest's trees), heightAt for the receiving plane, the live U.uSunDir;
 *   REAL_V1.shadow.vistaShade and farShade's depthPx/planeSeg/rebakeSunDeg.
 * Outputs: farShadeMap.setVista(...), one `[VISTA]` line per bake. `?vistaShade=0`, `?farShade=0` = off.
 * Invariants: baked when the sun turns past rebakeSunDeg or the forest has moved on, always at a centre on
 *   the wrapCentre lattice and never while squares are missing; the old map and its bounds stay until the
 *   new one is drawn. The method is the near map's own (createSunBake; `?farShade=splat` = crown splats).
 * How to change safely: keep the renderer state save/restore identical to farSunBake/farShadeBake or the
 *   offscreen target leaks the clear colour. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { REAL_V1 } from '../../config/realism';
import { urlParam } from '../../core/urlQuery';
import { U } from '../shared/uniforms';
import { farShadeMap } from './farShadeMap';
import { createCrownSplat, farTopCamera, renderCrownMap, type FarShadeData } from './farShadeBake';
import { createSunBake, SEAT_STEP } from './farSunBake';
import { wrapCentre } from '../../core/wrap';
import type { ShadeFeed } from '../scatter/shadeFeed';

type Renderer = THREE.WebGLRenderer | WebGPURenderer;

/** Wrap the impostor's per-draw hook (never replace it: the near bake wraps it too) and run `step`. */
function everyDraw(imp: THREE.Mesh, step: (renderer: Renderer, camera: THREE.Camera, sun: THREE.Vector3) => void): void {
  const prevHook = imp.onBeforeRender as ((...a: unknown[]) => void) | undefined;
  imp.onBeforeRender = ((...args: unknown[]) => {
    prevHook?.apply(imp, args);
    step(args[0] as Renderer, args[2] as THREE.Camera, U.uSunDir.value as THREE.Vector3);
  }) as never;
}
const turned = (sun: THREE.Vector3, last: THREE.Vector3): boolean =>
  !(sun.angleTo(last) <= REAL_V1.shadow.farShade.rebakeSunDeg * Math.PI / 180);

/** Publish a finished vista texture for farShadeMap's sampler. */
function publishVista(t: THREE.Texture, q: typeof REAL_V1.shadow.vistaShade, cx = 0, cz = 0): void {
  farShadeMap.setVista(t, new THREE.Vector2(cx - q.halfM, cz - q.halfM), q.halfM * 2, q.strength);
}

/** Splat-mode vista (`?farShade=splat`): same crown-splat kit as the near splat map. */
function installSplatVista(imp: THREE.Mesh, data: FarShadeData): void {
  const q = REAL_V1.shadow.farShade, vq = REAL_V1.shadow.vistaShade, n = data.r.length;
  // A crown narrower than minPx texels would vanish between samples at 4 m/px; grow its
  // splat radius only (the feed itself is untouched).
  const minR = vq.minPx * (vq.halfM * 2) / vq.px;
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) r[i] = Math.max(data.r[i]!, minR);
  const { scene, target, setSun } = createCrownSplat({ ...data, r }, {
    px: vq.px, halfM: vq.halfM, minSunY: q.minSunY, maxStretch: q.maxStretch, edge: q.edge
  });
  let cam: THREE.OrthographicCamera | null = null;
  const last = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  everyDraw(imp, (renderer, _camera, s) => {
    if (!turned(s, last)) return;
    last.copy(s);
    setSun(s);
    cam ??= farTopCamera(renderer, 0, 0, vq.halfM);
    renderCrownMap(renderer, target, scene, cam, 0, 0);
    publishVista(target.texture, vq);
  });
}

/** Woods come and go every second under a flying player; the far shade follows at this pace, ms. */
const PACE_MS = 8000;

/** Real-mode vista (default): the near map's own sun-depth bake over the whole forest in reach. Baked when
 *  the sun turns, and when the forest has moved on; the plane it lands on is moved a slice per frame first,
 *  and the old map stands (with its own centre) until the new one is drawn. */
function installRealVista(imp: THREE.Mesh, feed: ShadeFeed, heightAt: (x: number, z: number) => number): void {
  const q = REAL_V1.shadow.farShade, vq = REAL_V1.shadow.vistaShade, { field } = feed;
  void createSunBake(imp, feed, heightAt, {
    halfM: vq.halfM, depthPx: q.depthPx, planeSeg: q.planeSeg, px: vq.px
  }).then((kit) => {
    const last = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
    let baked = -1, going = -1, seat = 0, step = Infinity, next = 0, centre: readonly [number, number] = [0, 0];
    everyDraw(imp, (renderer, camera, s) => {
      if (going < 0 && field.settled && field.version !== baked && performance.now() >= next) {
        going = field.version; seat = 0;
        centre = wrapCentre(centre, camera.position.x, camera.position.z);
      }
      if (going >= 0) {
        const done = kit.seat(centre[0], centre[1], seat, seat + step);
        seat += step;
        if (!done) return;
        step = SEAT_STEP; // the first bake is behind the loading screen, in one go
      } else if (!turned(s, last)) return;
      const t0 = performance.now(), n = kit.bake(renderer, centre[0], centre[1], s).casters;
      publishVista(kit.target.texture, vq, centre[0], centre[1]);
      last.copy(s);
      if (going >= 0) { baked = going; going = -1; next = performance.now() + PACE_MS; }
      console.info(`[VISTA] trees=${n} at ${centre.join(', ')} ms=${(performance.now() - t0).toFixed(1)}`);
    });
  });
}

/** Install the world-anchored vista bake alongside the near map (called by the field culler). */
export function installVistaShade(imp: THREE.Mesh, feed: ShadeFeed,
  heightAt: (x: number, z: number) => number, splat: boolean): void {
  if (urlParam('farShade') === '0' || urlParam('vistaShade') === '0') return;
  if (splat) installSplatVista(imp, feed.snapshot());
  else installRealVista(imp, feed, heightAt);
}
