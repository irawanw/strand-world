/* heroImpostorLod.ts - the hero tree's 3-state mesh/impostor LOD in real mode.
 *
 * Port of SmartImposter renderer.rs update_instances: mesh only inside (a-h1), impostor only
 * beyond (b+h2), both in the band with a per-pixel dissolve. Distances scale with plant height
 * (lod_scale = clamp(height/16, 0.25, 1.2)); only plants near the camera own a mesh.
 * Invariants: one state step at a time, no Mesh<->Impostor skip; deterministic for a camera path;
 * the impostor is hidden from the sea's offscreen passes just like the mesh.
 * How to change safely: tunables live in HERO_LOD_V1; `?heroImp=0` keeps the old always-mesh path.
 */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import { loadManifestKind, loadPack } from './packLoader';
import { createImpostor } from './impostorRaster';
import { hideFromSeaPass } from '../../shared/seaPassHidden';
import type { HeroHandle } from '../../shared/heroRegistry';

// variant 3 = the hero's OWN tree (seed 1, 12 m, full leaf density) baked at build time
// with `?bakepack=oak`: the impostor is then the same geometry, not a lookalike.
// Distances scale with height (reference renderer.rs lod_scale), so a taller tree
// swaps later in absolute metres.
export const HERO_LOD_V1 = { lod: 90, band: 20, h1: 0.5, h2: 2, variant: 3 } as const;

/** Arm the async LOD. Nothing changes until the pack lands; a load failure keeps the mesh. */
export function armHeroImpostorLod(h: HeroHandle, base: string): void {
  const { scene, camera, meshes, centre } = h;
  const ls = Math.max(0.25, Math.min(1.2, h.heightM / 16));
  // `?heroLod=<m>` is a profiling override for the same-session distance A/B; the shipped
  // default stays HERO_LOD_V1 so no URL can silently change the look.
  const lodOverride = Number(new URLSearchParams(pageSearch()).get('heroLod'));
  const lod = lodOverride > 0 ? lodOverride : HERO_LOD_V1.lod;
  const a = (lod - HERO_LOD_V1.band * 0.5) * ls;
  const b = (lod + HERO_LOD_V1.band * 0.5) * ls;
  const h1 = HERO_LOD_V1.h1 * ls, h2 = HERO_LOD_V1.h2 * ls;
  let stage = 2; // starts as mesh; the first tick resolves the real state
  const tick0 = h.getTick();
  void (async () => {
    try {
      const kind = await loadManifestKind(base);
      // Fall back to the 12 m twin if the hero's own bake is not installed yet: a missing
      // variant must never leave the hero with no far LOD at all.
      const pack = await loadPack(base, kind, HERO_LOD_V1.variant)
        .catch(() => loadPack(base, kind, 1));
      const imp = createImpostor(pack, h.matrix, h.heightM);
      // The tick writes the dissolve on the real shader, so keep this reference BEFORE
      // any debug material swap (a swap used to leave it undefined and throw per frame).
      const mat = imp.mesh.material as THREE.ShaderMaterial;
      // Cost probe (see impostorRaster): 1 replaces the shader with a flat box,
      // 2 keeps the shader but returns before the march.
      const dbg = new URLSearchParams(pageSearch()).get('impDbg');
      if (dbg === '1') imp.mesh.material = new THREE.MeshBasicMaterial({ color: 0x22aa22 });
      else if (dbg === '2') (imp.mesh.material as THREE.ShaderMaterial).defines = { IMP_FLAT: 1 };
      // In-page cost probe: `?impDbg=<anything>` exposes the proxy and the mesh list so
      // a harness can toggle each draw and read sampleFrames() in ONE boot (no reload).
      if (dbg !== null) {
        (window as unknown as Record<string, unknown>).__IMP = imp.mesh;
        (window as unknown as Record<string, unknown>).__HERO_MESHES = meshes;
      }
      hideFromSeaPass(imp.mesh, 'subTexel');
      scene.add(imp.mesh);
      h.setTick((cam, dt): void => {
        tick0?.(cam, dt);
        const d = Math.hypot(cam.x - centre.x, cam.z - centre.z);
        // One transition per frame, with the reference's asymmetric hysteresis.
        if (stage === 2 && d > a - h1) stage = 1;
        else if (stage === 0 && d < b + h1) stage = 1;
        else if (stage === 1 && d < a - h2) stage = 2;
        else if (stage === 1 && d > b + h2) stage = 0;
        // The leaf LOD decides which chunk tier each leaf uses. Overriding EVERY mesh here
        // (the old code) switched all tier-0 AND tier-1 chunks back on - the D14 dither-split
        // regression: 14.6 M triangles at 10 m instead of the ~2 M the LOD had selected.
        // Keep the decision tick0 just made; only the impostor stage hides the whole tree.
        const leafVis = meshes.map((m) => m.visible);
        for (let i = 0; i < meshes.length; i++) {
          meshes[i]!.visible = i === 0 ? stage !== 0 : stage === 0 ? false : leafVis[i]!;
        }
        imp.mesh.visible = stage !== 2;
        mat.uniforms.uDissolve!.value = stage === 0 ? 1
          : stage === 2 ? 0 : Math.max(0, Math.min(1, (d - a) / Math.max(1e-4, b - a)));
        imp.setCamera(camera);
      });
      console.info(`[sotmOak] heroLod armed: mesh<${a.toFixed(1)}m, impostor>${b.toFixed(1)}m, h=${h1.toFixed(1)}/${h2.toFixed(1)}`);
    } catch (e) {
      console.warn('[sotmOak] heroLod pack load failed, mesh stays', e);
    }
  })();
}
