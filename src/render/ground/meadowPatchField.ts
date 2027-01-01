/* meadowPatchField.ts - the far meadow (`?g11g2=1`): TreeGen grass PATCHES as impostors, 120-900 m.
 * PT.12 CP2: L2 look targets share config/grass/meadowLook ratios with the L1 tufts;
 *   `?g11g2=0` disables this level under the `?g11=1` master.
 * Purpose: past the blade field the terrain paints one flat colour ("meadow still bald", user
 *   12-14). This bakes a few 4.5 x 4.5 m TreeGen grass patches (src/veg/grass/tuftGeo patchGeometry)
 *   into octahedral impostors (ptImpostorBake, the tree bake) and scatters them where the grass
 *   grows - the SAME density the blades use (grassPatch densityAtQuery x shore gate) - so a far
 *   hill reads as tufted sward, not felt.
 * Inputs: SystemDeps (scene, camera, renderer, config.seed, dem). Outputs: one impostor field per
 *   preset (mountFieldImpostor with packOverride/recordsOverride), farShade false.
 * Invariants: WebGPU only (TSL materials); bakes strictly serial (PT.10f); sites deterministic
 *   (core/rng by lattice index); no site below sea + 1 m or on slope >= 35 deg; keep(d) full to
 *   fullM, 0 at outerM, and thinned past thinFromM by (thinFromM/d)^2 with the instance scale
 *   grown 1/sqrt(keep) (patch size, never blade width) so far cover stays.
 * How to change safely: numbers live in MEADOW_PATCH below (one line each); sites regenerate when
 *   the camera moved > regenM; the main-thread site pass is chunked (yields every 4k queries). */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import type { System } from '../../app/systems';
import type { SystemDeps } from '../../app/systemDeps';
import { rand } from '../../core/rng';
import { smoothstep } from '../../core/math';
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import { queryAt } from '../../world/materials/splat';
import { placementWeights } from '../../world/materials/placementSplat';
import { densityAtQuery } from '../../world/scatter/grassPatch';
import { GRASS_V1 } from '../../config/grass';
import { MEADOW_LOOK, meadowBladeMean, meadowLookRatios } from '../../config/grass/meadowLook';
import { WATER_V1 } from '../../config/water';
import { patchGeometry, type TuftPreset } from '../../veg/grass/tuftGeo';
import { bakePtImpostor } from '../../veg/pt/ptImpostorBake';
import type { PtLod, PtWireMaps } from '../../veg/pt/ptBuild';
import { mountFieldImpostor } from '../scatter/fieldForestSetup';
import { setImpostorNearHole } from '../veg/pack/impostorBlendTsl';
import type { LoadedPack } from '../veg/pack/packLoader';

export const MEADOW_PATCH = {
  /** patch edge, metres; the bake frame radius must cover its half-diagonal (3.18 m) */
  sizeM: 4.5, frameRM: 3.3, heightM: 0.65, tuftsPerM2: 7,
  /** clumps: value-noise cell (m) and the noise band that fades a site in; gaps show the ground */
  clumpM: 14, clumpLo: 0.45, clumpHi: 0.6,
  /** colour-class noise cell, metres (big drifts of one look) */
  lookM: 45,
  /** site lattice step (patches touch with jitter) and the density sample step, metres */
  stepM: 3.0, densStepM: 9.6,
  /** the blades own the near field: patches are discarded inside x, dither in over x..y (metres) */
  nearHole: [90, 120] as const,
  /** ring: full to fullM, keep curve to 0 at outerM; thinning past thinFromM */
  fullM: 700, outerM: 900, thinFromM: 300, scaleCap: 2.0,
  /** sites regenerate after the camera moved this far, metres */
  regenM: 180,
  presets: ['meadow', 'pasture', 'sedge'] as readonly TuftPreset[]
} as const;

export function meadowPatchOn(): boolean {
  if (typeof location === 'undefined') return false;
  const q = new URLSearchParams(pageSearch());
  return q.get('g11g2') === '1' || (q.get('g11') === '1' && q.get('g11g2') !== '0');
}
export function createMeadowPatchField(deps: SystemDeps): System { return new MeadowPatchField(deps); }

const px1 = (r: number, g: number, b: number): { data: Uint8Array; w: number; h: number } =>
  ({ data: new Uint8Array([r, g, b, 255]), w: 1, h: 1 });

/** Which preset grows at a site: sedge on wet ground, pasture where it is dry, meadow otherwise. */
function presetAt(moist: number): number {
  if (moist > 0.72) return 2;
  if (moist < 0.08) return 1;
  return 0;
}

type V3 = [number, number, number];
/** Mean vertex colour of a baked patch (the bake's leaf map is white). */
function meanColour(g: THREE.BufferGeometry): V3 {
  const c = g.getAttribute('color'), m: V3 = [0, 0, 0];
  for (let i = 0; i < c.count; i++) { m[0] += c.getX(i); m[1] += c.getY(i); m[2] += c.getZ(i); }
  return m.map((v) => Math.max(1e-4, v / c.count)) as V3;
}
/** The far meadow's LOOKS: (patch preset, target albedo). Contrast against the sward is the
 * point - a patch the colour of the ground is invisible (v2, 12-15). Targets are relative to the
 * blade mean M = 0.7 lush + 0.3 straw. */
function looks(): { preset: number; target: V3 }[] {
  const M = meadowBladeMean(), ratios = meadowLookRatios();
  const scale = (r: readonly number[]): V3 => M.map((v, k) => v * r[k]!) as V3;
  return [
    { preset: 0, target: scale([MEADOW_LOOK.darkRatio, MEADOW_LOOK.darkRatio, MEADOW_LOOK.darkRatio]) },
    { preset: 0, target: scale(ratios.seed) },  // yellow-green seeding grass
    { preset: 1, target: scale(ratios.straw) }, // dry straw drift
    { preset: 2, target: scale(MEADOW_LOOK.sedgeRatio) }
  ];
}
const LOOKS = looks();
/** smooth value noise 0..1 on a `cellM` lattice, deterministic per (seed, salt) */
function vnoise(seed: number, salt: number, x: number, z: number, cellM: number): number {
  const fx = x / cellM, fz = z / cellM, ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const r = (a: number, b: number): number => rand(seed, salt, ix + a, iz + b);
  return (r(0, 0) * (1 - sx) + r(1, 0) * sx) * (1 - sz) + (r(0, 1) * (1 - sx) + r(1, 1) * sx) * sz;
}

class MeadowPatchField implements System {
  readonly name = 'meadowPatch';
  readonly perFrame = true;
  private readonly height: ReturnType<typeof createHeightField>;
  private fields: MaterialFields | null = null;
  private packs: (LoadedPack | null)[] = [];
  /** per preset: blade-mean colour / patch vertex-colour mean (matches the sward the blades paint) */
  private means: V3[] = [];
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly packOwned: Array<{ dispose(): void }> = [];
  private mounted: (THREE.Mesh | null)[] = [];
  private started = false;
  private busy = false;
  private readonly at = new THREE.Vector3(1e9, 0, 0);

  constructor(private readonly deps: SystemDeps) {
    this.height = createHeightField(deps.config.seed, deps.dem?.map ?? null);
  }

  update(): void {
    if (!this.started) {
      this.started = true;
      const be = (this.deps.renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend;
      if (be?.isWebGPUBackend !== true) { console.warn('[g11g2] WebGPU only - inert'); return; }
      void this.boot().catch((e) => console.error('[g11g2] boot failed', e));
      return;
    }
    if (this.busy || !this.packs.length) return;
    const cam = this.deps.camera.position;
    if (Math.hypot(cam.x - this.at.x, cam.z - this.at.z) > MEADOW_PATCH.regenM) void this.regen();
  }

  private async boot(): Promise<void> {
    this.busy = true;
    const t0 = performance.now();
    const P = MEADOW_PATCH;
    const white = px1(255, 255, 255), flatN = px1(128, 128, 255), orm = px1(255, 255, 0);
    const maps: PtWireMaps = { bark: { albedo: white, normal: flatN, orm }, leaf: { albedo: white, normal: flatN, orm } };
    const wood = new THREE.BufferGeometry();
    wood.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1e-4, 0, 0, 0, 1e-4, 0]), 3));
    wood.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    wood.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    for (let i = 0; i < P.presets.length; i++) {
      const leaf = patchGeometry(P.presets[i]!, 101 + i * 37, P.sizeM, P.heightM, P.tuftsPerM2);
      const lod: PtLod = { wood, leaf, woodTris: 1, leafTris: (leaf.index?.count ?? 0) / 3 };
      this.means.push(meanColour(leaf));
      const baked = await bakePtImpostor(this.deps.renderer as unknown as THREE.WebGLRenderer, [lod, lod, lod], maps,
        P.heightM, { refH: P.heightM, kind: 'ptMeadowPatch', radiusMinM: P.frameRM });
      leaf.dispose();
      if (baked) this.packOwned.push({ dispose: () => baked.dispose() });
      this.packs.push(baked?.pack ?? null);
      console.info(`[g11g2] ${P.presets[i]} patch: ${lod.leafTris} tris, bake ${baked ? 'ok' : 'FAILED'}`);
    }
    wood.dispose();
    this.fields = new MaterialFields(this.deps.config.seed, this.height);
    console.info(`[g11g2] bakes ${(performance.now() - t0).toFixed(0)} ms`);
    this.busy = false;
    await this.regen();
  }

  /** Grass density 0..1 at (x, z): the blades' own rule (grassPatch densityAtQuery) x the shore gate. */
  private densityAt(x: number, z: number): { d: number; moist: number } {
    const q = queryAt(this.height, this.fields!, x, z);
    const w = placementWeights(q);
    const shore = smoothstep(WATER_V1.shore.vegFootM, WATER_V1.shore.vegTopM, this.height.heightAt(x, z) - WATER_V1.seaLevelM);
    return { d: densityAtQuery(q, w, GRASS_V1.grass) * shore, moist: q.moisture };
  }

  private async regen(): Promise<void> {
    if (!this.fields) return;
    this.busy = true;
    const t0 = performance.now();
    const P = MEADOW_PATCH, cam = this.deps.camera.position, seed = this.deps.config.seed;
    this.at.set(cam.x, 0, cam.z);
    // 1) density lattice (coarse), chunked so the frame keeps going
    const n = Math.ceil((2 * P.outerM) / P.densStepM) + 1, x0 = cam.x - P.outerM, z0 = cam.z - P.outerM;
    const dens = new Float32Array(n * n), moist = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      const gx = i % n, gz = Math.floor(i / n), x = x0 + gx * P.densStepM, z = z0 + gz * P.densStepM;
      if (Math.hypot(x - cam.x, z - cam.z) <= P.outerM + P.densStepM) {
        const s = this.densityAt(x, z); dens[i] = s.d; moist[i] = s.moist;
      }
      if (i % 4096 === 4095) await new Promise((r) => setTimeout(r, 0));
    }
    const bil = (a: Float32Array, x: number, z: number): number => {
      const fx = (x - x0) / P.densStepM, fz = (z - z0) / P.densStepM;
      const ix = Math.min(n - 2, Math.max(0, Math.floor(fx))), iz = Math.min(n - 2, Math.max(0, Math.floor(fz)));
      const tx = fx - ix, tz = fz - iz, k = iz * n + ix;
      return (a[k]! * (1 - tx) + a[k + 1]! * tx) * (1 - tz) + (a[k + n]! * (1 - tx) + a[k + n + 1]! * tx) * tz;
    };
    // 2) sites on the world-anchored stepM lattice (deterministic per lattice index)
    const out: number[][] = LOOKS.map(() => []);
    const ix0 = Math.floor(x0 / P.stepM), iz0 = Math.floor(z0 / P.stepM), m = Math.ceil((2 * P.outerM) / P.stepM);
    for (let a = 0; a <= m; a++) for (let b = 0; b <= m; b++) {
      const ix = ix0 + a, iz = iz0 + b;
      const x = (ix + 0.5 + 0.8 * (rand(seed, ix, iz, 1) - 0.5)) * P.stepM;
      const z = (iz + 0.5 + 0.8 * (rand(seed, ix, iz, 2) - 0.5)) * P.stepM;
      const dCam = Math.hypot(x - cam.x, z - cam.z);
      if (dCam > P.outerM) continue;
      const d = bil(dens, x, z);
      const clump = smoothstep(P.clumpLo, P.clumpHi, 0.65 * vnoise(seed, 11, x, z, P.clumpM) + 0.35 * vnoise(seed, 12, x, z, P.clumpM * 0.37));
      if (d <= 0.02 || rand(seed, ix, iz, 3) >= d * clump) continue;
      const y = this.height.heightAt(x, z);
      if (y < WATER_V1.seaLevelM + 1) continue;
      const sx = this.height.heightAt(x + 1, z) - y, sz = this.height.heightAt(x, z + 1) - y;
      if (Math.atan(Math.hypot(sx, sz)) * 57.2958 >= 35) continue;
      const wet = presetAt(bil(moist, x, z)) === 2;
      const lk = vnoise(seed, 13, x, z, P.lookM) + 0.15 * (rand(seed, ix, iz, 6) - 0.5);
      const k = wet ? 3 : lk < 0.4 ? 0 : lk < 0.62 ? 1 : 2;
      out[k]!.push(x, y, z, rand(seed, ix, iz, 4) * Math.PI * 2, 0.85 + 0.3 * rand(seed, ix, iz, 5), 0);
    }
    await this.mountAll(out.map((o) => new Float32Array(o)));
    console.info(`[g11g2] regen ${(performance.now() - t0).toFixed(0)} ms, sites ${out.map((o) => o.length / 6).join('/')}`);
    (globalThis as unknown as { __G11?: unknown }).__G11 = { regenMs: Math.round(performance.now() - t0), sites: out.map((o) => o.length / 6) };
    this.busy = false;
  }

  private async mountAll(recs: Float32Array[]): Promise<void> {
    const P = MEADOW_PATCH;
    for (const m of this.mounted) if (m) this.deps.scene.remove(m);
    for (const d of this.owned.splice(0)) d.dispose();
    this.mounted = [];
    const keep = (dM: number): number => {
      const ring = 1 - smoothstep(P.fullM, P.outerM, dM);
      const thin = dM <= P.thinFromM ? 1 : Math.min(1, (P.thinFromM / dM) ** 2);
      return ring * thin;
    };
    const den = { fullM: P.fullM, edgeM: P.outerM * 0.95, vistaM: P.outerM, midKeep: 0.35, beyondKeep: 0,
      bucketM: 64, scaleCap: P.scaleCap, keep };
    for (let i = 0; i < recs.length; i++) {
      const look = LOOKS[i]!, pack = this.packs[look.preset];
      if (!pack || !recs[i]!.length) { this.mounted.push(null); continue; }
      const imp = await mountFieldImpostor({
        scene: this.deps.scene, owned: this.owned, packRoot: '', packVariant: 0,
        packOverride: pack, recordsOverride: recs[i]!,
        heightAt: (x, z) => this.height.heightAt(x, z), seaLevel: 0, cut: () => false,
        treeScale: 1, standParams: 1, density: den, farShade: false
      });
      if (imp) {
        const mat = imp.material as THREE.ShaderMaterial;
        setImpostorNearHole(mat, P.nearHole[0], P.nearHole[1]);
        const mc = this.means[look.preset]!;
        (mat.uniforms.uTint?.value as THREE.Vector3 | undefined)?.set(look.target[0] / mc[0], look.target[1] / mc[1], look.target[2] / mc[2]);
      }
      this.mounted.push(imp);
    }
  }

  dispose(): void {
    for (const m of this.mounted) if (m) this.deps.scene.remove(m);
    for (const d of [...this.owned.splice(0), ...this.packOwned.splice(0)]) d.dispose();
  }
}
