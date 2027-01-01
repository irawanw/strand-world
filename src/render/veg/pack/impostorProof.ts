/* impostorProof.ts - R6g flag-only proof: 20 instanced impostors in ONE draw.
 * One instance sits at the hero oak; 19 are far below the world so only the hero is visible.
 * ?impInst=1 arms it on WebGPU; the default page never imports a pack or creates this mesh.
 */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import type { System } from '../../../app/systems';
import type { SystemDeps } from '../../../app/systemDeps';
import { HERO_V1 } from '../../../config/hero';
import { loadManifestKind, loadPack } from './packLoader';
import { createImpostorInstances, type ImpPlacement } from './impostorInstances';
import { createHeightField } from '../../../world/height/createField';
import { hideFromSeaPass } from '../../shared/seaPassHidden';

export function createImpostorProofSystem(deps: SystemDeps): System {
  const base = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`;
  let mesh: THREE.Mesh | null = null;
  void (async () => {
    try {
      const kind = await loadManifestKind(base);
      const pack = await loadPack(base, kind, 3);
      const ground = createHeightField(deps.config.seed, deps.dem?.map ?? null);
      const y = ground.heightAt(HERO_V1.tree.x, HERO_V1.tree.z) + 6.14;
      const placements: ImpPlacement[] = [{ pos: new THREE.Vector3(HERO_V1.tree.x, y, HERO_V1.tree.z), yaw: 0, scale: 1 }];
      const n = Number(new URLSearchParams(pageSearch()).get('impN') ?? 0) | 0;
      if (n > 0) for (const q of fieldPlacements(n, ground)) placements.push(q); // 280k cost probe: a real-spacing field
      else for (let i = 1; i < 20; i++) placements.push({ pos: new THREE.Vector3(1e6 + i, -1e5 - i, 0), yaw: 0, scale: 0.0001 });
      mesh = createImpostorInstances(pack, placements);
      hideFromSeaPass(mesh, 'subTexel');
      deps.scene.add(mesh);
      (window as unknown as Record<string, unknown>).__IMPINST = mesh;
      console.info(`[R6g] instanced impostor armed: ${placements.length} instances, 1 draw`);
    } catch (e) { console.warn('[R6g] proof pack load failed', e); }
  })();
  return {
    name: 'impInstProof',
    update(): void { /* the material syncs onBeforeRender */ },
    dispose(): void {
      if (mesh) { deps.scene.remove(mesh); mesh.geometry.dispose(); }
    }
  };
}

/** `impN=N`: N impostors on a jittered 5 m grid (400 trees/ha, the stand's density), filling
 *  rings outward from 60 m around the hero slot. Measurement only: no hand-off, no culling. */
function fieldPlacements(n: number, ground: { heightAt(x: number, z: number): number }): ImpPlacement[] {
  const out: ImpPlacement[] = [], step = 5, r0 = 60;
  let h = 1;
  const rnd = (): number => { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((h >>> 0) % 10000) / 10000; };
  for (let ring = 0; out.length < n; ring++) {
    const half = Math.ceil(r0 / step) + ring;
    for (let gx = -half; gx <= half && out.length < n; gx++) for (let gz = -half; gz <= half && out.length < n; gz++) {
      if (Math.max(Math.abs(gx), Math.abs(gz)) !== half) continue;
      const x = HERO_V1.tree.x + gx * step + (rnd() - 0.5) * 3, z = HERO_V1.tree.z + gz * step + (rnd() - 0.5) * 3;
      out.push({ pos: new THREE.Vector3(x, ground.heightAt(x, z) + 6.14, z), yaw: rnd() * Math.PI * 2, scale: 0.85 + rnd() * 0.3 });
    }
  }
  return out;
}
