/* vistaShadeBake.ts - FLY CP1: world-anchored vista crown shade under the near far-shade map.
 * Purpose: the near far-shade map (farShadeMap) recentres on a 256 m walk, so crowns beyond
 *   its 2 km square had no shade until the square jumped onto them (the far-tree shadow pop).
 *   This bake covers the whole world (16384 m at 4 m/px, centre 0,0) and never moves with the
 *   camera; farShadeMap samples it outside the near square and across a wide crossfade band
 *   inside the near square (vistaShade.blend), so a near recentre changes detail only.
 * Inputs: the field culler's sorted FarShadeData (crown origins, ground y, radii), heightAt
 *   for the real sun-depth receiver plane, and the live U.uSunDir; REAL_V1.shadow.vistaShade
 *   (halfM, px, minPx, strength) plus farShade's depthPx/planeSeg/rebakeSunDeg.
 * Outputs: farShadeMap.setVista(...) once at boot and again only when the sun turns past
 *   farShade.rebakeSunDeg; one `[VISTA]` line per bake. `?vistaShade=0` = A/B off;
 *   `?farShade=0` disables both maps.
 * Invariants: never rebakes on camera motion (the no-pop rule). The map method matches the
 *   near map: default `mode: 'real'` uses the shared sun-depth + resolve-plane kit from
 *   farSunBake.ts (`?farShade=splat` uses farShadeBake's crown splat), so the near square
 *   swapping in for the vista changes resolution, not shadow method (acceptance 1).
 * How to change safely: keep halfM = worldSizeM/2 while the map is world-anchored; a larger
 *   world needs a new centre/halfM pair here AND in farShadeMap's sampling (the vista bounds
 *   are uniforms set by setVista). Keep the renderer state save/restore identical to
 *   farSunBake/farShadeBake or the offscreen target leaks the clear colour. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { REAL_V1 } from '../../config/realism';
import { urlParam } from '../../core/urlQuery';
import { U } from '../shared/uniforms';
import { farShadeMap } from './farShadeMap';
import { createCrownSplat, farTopCamera, renderCrownMap, type FarShadeData } from './farShadeBake';
import { createSunBake } from './farSunBake';

type Renderer = THREE.WebGLRenderer | WebGPURenderer;

/** Wrap the impostor's per-draw hook (never replace it: the near bake wraps it too) and run
 *  `shoot` once at boot and again only when U.uSunDir turns past farShade.rebakeSunDeg. */
function bakeOnSunTurn(imp: THREE.Mesh, n: number, shoot: (renderer: Renderer, s: THREE.Vector3) => void): void {
  const deg = REAL_V1.shadow.farShade.rebakeSunDeg * Math.PI / 180;
  let baked = false;
  const lastSun = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  const prevHook = imp.onBeforeRender as ((...a: unknown[]) => void) | undefined;
  imp.onBeforeRender = ((...args: unknown[]) => {
    prevHook?.apply(imp, args);
    const renderer = args[0] as Renderer, s = U.uSunDir.value as THREE.Vector3;
    if (baked && s.angleTo(lastSun) <= deg) return;
    lastSun.copy(s);
    const t0 = performance.now();
    shoot(renderer, s);
    console.info(`[VISTA] trees=${n} ms=${(performance.now() - t0).toFixed(1)}`);
    baked = true;
  }) as never;
}

/** Publish a finished vista texture for farShadeMap's sampler. */
function publishVista(t: THREE.Texture, q: typeof REAL_V1.shadow.vistaShade): void {
  farShadeMap.setVista(t, new THREE.Vector2(-q.halfM, -q.halfM), q.halfM * 2, q.strength);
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
  bakeOnSunTurn(imp, n, (renderer, s) => {
    setSun(s);
    cam ??= farTopCamera(renderer, 0, 0, vq.halfM);
    renderCrownMap(renderer, target, scene, cam, 0, 0);
    publishVista(target.texture, vq);
  });
}

/** Real-mode vista (default): the near map's own sun-depth bake at world map size. */
function installRealVista(imp: THREE.Mesh, data: FarShadeData,
  heightAt: (x: number, z: number) => number): void {
  const q = REAL_V1.shadow.farShade, vq = REAL_V1.shadow.vistaShade;
  void createSunBake(imp, data, heightAt, {
    halfM: vq.halfM, depthPx: q.depthPx, planeSeg: q.planeSeg, px: vq.px, fixed: true
  }).then((kit) => {
    bakeOnSunTurn(imp, data.r.length, (renderer, s) => {
      kit.bake(renderer, 0, 0, s);
      publishVista(kit.target.texture, vq);
    });
  });
}

/** Install the world-anchored vista bake alongside the near map (called by the field culler). */
export function installVistaShade(imp: THREE.Mesh, data: FarShadeData,
  heightAt: (x: number, z: number) => number, splat: boolean): void {
  if (urlParam('farShade') === '0' || urlParam('vistaShade') === '0') return;
  if (splat) installSplatVista(imp, data);
  else installRealVista(imp, data, heightAt);
}
