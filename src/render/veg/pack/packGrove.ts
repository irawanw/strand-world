/* packGrove.ts - the spawn-visible pack forest: far trees drawn as depth-marched
 * impostors baked from the same oak packs the mesh LOD uses.
 *
 * The shipped spawn is ~2 km outside the POC square, so the square's pack plants are never in
 * frame. This plants a deterministic grove around the hero oak and draws each tree as a pack
 * impostor; old scatter trees in the same disc are rejected by worldPoc.packGroveExcludes.
 * Inputs: shared SystemDeps. Outputs: impostor meshes + a per-frame camera update.
 * Invariants: core/rng only; dry ground only; every mesh hidden from the sea passes.
 * How to change safely: GROVE_V1 owns count/radii; groveNear/groveDbg/groveAlways are check flags.
 */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import { rand } from '../../../core/rng';
import { createHeightField } from '../../../world/height/createField';
import { HERO_V1 } from '../../../config/hero';
import type { SystemDeps } from '../../../app/systemDeps';
import type { System } from '../../../app/systems';
import { loadManifestKind, loadPack, type LoadedPack } from './packLoader';
import { createImpostor, type Impostor } from './impostorRaster';
import { hideFromSeaPass } from '../../shared/seaPassHidden';

export const GROVE_V1 = {
  count: 22, rMin: 85, rMax: 420, seed: 23, minGround: 0.8,
  /** A grove tree on a bare steep slope reads as a stray duplicate of the hero.
   *  Grade = |grad(height)|; 0.20 is about 11 degrees and was picked from the
   *  100 m A/B plates (0.35 and 0.50 still left a tree on the left hillside). */
  maxSlope: 0.20
} as const;

interface GroveEntry { centre: THREE.Vector3; imp: Impostor }

/** One seeded tree: position, dry-ground check, and its impostor proxy. */
function placeOne(i: number, packs: LoadedPack[], q: URLSearchParams,
  height: ReturnType<typeof createHeightField>, cuts: Float32Array,
  scene: THREE.Scene, entries: GroveEntry[]): void {
  const near = q.get('groveNear') === '1';
  const maxSlope = Number(q.get('groveSlope')) || GROVE_V1.maxSlope;
  const [hx, hz] = near ? [-1828, -3984] : [HERO_V1.tree.x, HERO_V1.tree.z];
  const rMin = near ? 9 : GROVE_V1.rMin, rMax = near ? 26 : GROVE_V1.rMax;
  const purpose = 0x4f414b47;
  for (let t = 0; t < 24; t++) {
    const a = rand(GROVE_V1.seed, purpose, i, t, 0) * Math.PI * 2;
    const r = rMin + (rMax - rMin) * Math.sqrt(rand(GROVE_V1.seed, purpose, i, t, 1));
    const x = hx + Math.cos(a) * r, z = hz + Math.sin(a) * r;
    height.cutsAt(x, z, cuts, 0);
    const y = cuts[0]!;
    if (y <= GROVE_V1.minGround) continue;
    // Reject bare steep slopes: the user's eye caught a grove impostor sitting on the
    // hillside left of the hero, where it read as a second copy of the live tree.
    const d = 6;
    const gx = (height.heightAt(x + d, z) - height.heightAt(x - d, z)) / (2 * d);
    const gz = (height.heightAt(x, z + d) - height.heightAt(x, z - d)) / (2 * d);
    if (Math.hypot(gx, gz) > maxSlope) continue;
    const pack = packs[i % packs.length]!;
    // createImpostor takes the LIVE trunk base and adds the bake's bbox-centre offset itself.
    const centre = new THREE.Vector3(x, y, z);
    const imp = createImpostor(pack, centre);
    if (q.get('groveAlways') === '1') {
      (imp.mesh.material as THREE.Material).depthTest = false;
      imp.mesh.renderOrder = 999;
    }
    if (q.get('groveDbg') === '1') {
      imp.mesh.material = new THREE.MeshBasicMaterial({
        color: 0xff00ff, wireframe: true, transparent: true, opacity: 0.85, depthTest: false
      });
    }
    hideFromSeaPass(imp.mesh, 'subTexel');
    scene.add(imp.mesh);
    entries.push({ centre, imp });
    return;
  }
}

export function createPackGroveSystem(deps: SystemDeps): System {
  const { scene, camera, config, dem } = deps;
  const entries: GroveEntry[] = [];
  const height = createHeightField(config.seed, dem?.map ?? null);
  const cuts = new Float32Array(3);
  const base = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`;
  const q = new URLSearchParams(pageSearch());
  let disposed = false;

  void (async () => {
    try {
      const kind = await loadManifestKind(base);
      const packs = await Promise.all([0, 1, 2].map((v) => loadPack(base, kind, v)));
      if (disposed) return;
      for (let i = 0; i < GROVE_V1.count; i++) placeOne(i, packs, q, height, cuts, scene, entries);
      console.info(`[packGrove] ${entries.length} pack impostors`);
    } catch (e) {
      console.warn('[packGrove] pack load failed, live trees stay', e);
    }
  })();

  return {
    name: 'packGrove',
    update(): void { for (const e of entries) e.imp.setCamera(camera); },
    render(): void { for (const e of entries) e.imp.setCamera(camera); },
    dispose(): void {
      disposed = true;
      for (const e of entries) { scene.remove(e.imp.mesh); e.imp.dispose(); }
      entries.length = 0;
    }
  };
}
