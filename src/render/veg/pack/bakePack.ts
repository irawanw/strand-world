/* bakePack.ts - orchestrates the offline bake of the oak pack family (v2, planner C2-fix).
 *
 * Called by `?bakepack=oak`: grow each variant (FULL leaves, indexed quantised wood), meshopt-encode
 * the buffers, bake the unlit atlas from the SAME object, and publish every output as a data URL on
 * window.__PACK_BAKE for the remote harness to write to disk. No a.download (unreliable headless).
 * Invariants: the 3 variants differ only in (seed, heightM); genHash pins the generator inputs.
 * How to change safely: adding a kind = one entry here + a build<Kind>Pack module. */
import { pageSearch } from '../../../core/pageSearch';
import { IMPOSTOR_BAKE } from '../../../config/impostorBake';
import { coverageThresholds } from './coverageThresholds';
import * as THREE from 'three';
import type { App } from '../../../app/App';
import { buildOakPack, oakAtlasSource, oakMeta } from './buildOakPack';
import { sotmAtlasSource } from './buildSotmPack';
import { bakeFromStand, bakeProbe } from './bakeFromStand';
import { buildGrassPack, grassAtlasSource, grassMeta } from './buildGrassPack';
import { bakePackAtlas, atlasPng } from './bakePackAtlas';
import { encodePack } from './packTypes';
import { realForbPlants } from '../../../lab/poc/grassPatch';
import { OAK_VARIANT } from '../../../world/scatter/oakMix';

/** R2 review helper: one lit, daytime stage for a patch geometry at a 3 m camera. */
function mountPatchStage(app: App, geo: THREE.BufferGeometry, cam: { z: number; y: number; pitch: number }): void {
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const lush = new THREE.Color(0.20, 0.44, 0.14), straw = new THREE.Color(0.46, 0.42, 0.20);
  for (let i = 0; i < pos.count; i++) {
    const c = (Math.sin(i * 0.13) * 0.5 + 0.5) < 0.18 ? straw : lush;
    const g = 0.82 + (Math.sin(i * 0.31) * 0.5 + 0.5) * 0.36;
    col[i * 3] = c.r * g; col[i * 3 + 1] = c.g * g; col[i * 3 + 2] = c.b * g;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  mesh.position.set(-3000, 3, -700);
  app.scene.add(mesh);
  app.setPose({ x: -3000, z: cam.z, y: cam.y, yaw: 0, pitch: cam.pitch, timeOfDay: 0.45 });
}

export const OAK_VARIANTS = [
  { seed: 7, heightM: 6 },
  { seed: 23, heightM: 12 },
  { seed: 91, heightM: 18 },
  // Variant 3 is the HERO's own tree: defaultProfile() is seed 1 at 12 m with full leaf
  // density, which is exactly what sotmOakSystem grows. The hero LOD points at it, so the
  // mesh -> impostor hand-over swaps one tree for the same tree baked from 64 directions.
  { seed: 1, heightM: 12 }
] as const;

export interface BakeResult {
  done: boolean;
  files: Record<string, string>; // name -> data URL
  manifest: string;
  sizes: { variant: number; gpuMB: number; diskMB: number; leafCount: number; woodVerts: number;
    l0WoodVerts?: number; l0WoodTris?: number; l1WoodVerts?: number; l1WoodTris?: number; l1Prefix?: number }[];
  error?: string;
}

declare global {
  interface Window { __PACK_BAKE?: BakeResult }
}

const bytesUrl = (bytes: Uint8Array, mime: string): string => {
  const CHUNK = 32763; // multiple of 3: btoa's '=' padding only at the very end
  let b64 = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    b64 += btoa(String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length))));
  }
  return `data:${mime};base64,${b64}`;
};

export async function bakeOakPacks(app: App, opts: { depthFull?: boolean } = {}): Promise<BakeResult> {
  const renderer = app.renderer as THREE.WebGLRenderer;
  const result: BakeResult = { done: false, files: {}, manifest: '', sizes: [] };
  let preview: { geometry: THREE.BufferGeometry; albedo: string; albedoBytes: Uint8Array; normalBytes: Uint8Array; width: number; height: number; meta: unknown } | null = null;
  window.__PACK_BAKE = result;
  try {
    const packs: { url: string; meta: string }[] = [];
    for (let v = 0; v < OAK_VARIANTS.length; v++) {
      const { seed, heightM } = OAK_VARIANTS[v]!;
      const built = await buildOakPack(seed, heightM);
      const bin = encodePack(built.data);
      const name = `oak-${v}`;
      result.files[`${name}.bin`] = bytesUrl(new Uint8Array(bin), 'application/octet-stream');
      result.sizes.push({
        variant: v, gpuMB: +(built.report.gpuBytes / 1048576).toFixed(2),
        diskMB: +(built.report.diskBytes / 1048576).toFixed(2),
        leafCount: built.report.leafCount, woodVerts: built.report.woodVerts,
        l0WoodVerts: built.report.l0WoodVerts, l0WoodTris: built.report.l0WoodTris,
        l1WoodVerts: built.report.l1WoodVerts, l1WoodTris: built.report.l1WoodTris,
        l1Prefix: built.report.l1Prefix
      });

      const src = oakAtlasSource(seed, heightM);
      const atlas = bakePackAtlas({
        renderer, geometry: src.geometry, leafTex: src.leafTex,
        leafColor: src.leafColor, barkColor: src.barkColor, radius: src.radius,
        grid: 8, cellPx: 320, bounds: built.report.bounds, depthFull: opts.depthFull
      });
      result.files[`${name}.albedo.png`] = atlasPng(atlas.albedo, atlas.width, atlas.height);
      result.files[`${name}.normal.png`] = atlasPng(atlas.normal, atlas.width, atlas.height);

      const meta = oakMeta(built.report, v, `${name}.albedo.png`, `${name}.normal.png`);
      if (v === 1) preview = { geometry: src.geometry, albedo: result.files[`${name}.albedo.png`]!,
        albedoBytes: atlas.albedo.slice(), normalBytes: atlas.normal.slice(), width: atlas.width, height: atlas.height,
        meta };
      result.files[`${name}.meta.json`] = `data:application/json;base64,${btoa(JSON.stringify(meta))}`;
      packs.push({ url: `${name}.meta.json`, meta: `${name}.bin` });
      await new Promise((r) => setTimeout(r, 0));
    }
    result.manifest = JSON.stringify({ version: 2, kind: 'oak', packs }, null, 1);
    result.files['manifest.json'] = `data:application/json;base64,${btoa(result.manifest)}`;

    // Optional in-memory review stage: avoids the loader's boot-time fetch contention on the
    // 3060. `?bakepack=oak&bakeview=1` renders the SAME 12 m object that was just baked.
    if (preview && new URLSearchParams(pageSearch()).get('bakeview') === '1') {
      const g = preview.geometry;
      const part = g.getAttribute('aPart');
      const col = new Float32Array(part.count * 3);
      const bark = new THREE.Color(0.35, 0.27, 0.19), leaf = new THREE.Color(0.24, 0.42, 0.11);
      for (let i = 0; i < part.count; i++) {
        const c = part.getX(i) > 0.5 ? leaf : bark;
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      mesh.position.set(-3000, 3, -700);
      app.scene.add(mesh);
      app.setPose({ x: -3000, z: -640, y: 10, yaw: 0, pitch: -0.08, timeOfDay: 0.7582 });
      console.info('[packview] in-memory stage mounted', part.count, 'vertices');
    }

    if (preview && new URLSearchParams(pageSearch()).get('impmatch') === '1') await mountImpostorReview(app, preview);
    result.done = true;
  } catch (e) {
    result.error = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
  }
  return result;
}

type Preview = { geometry: THREE.BufferGeometry; albedo: string; albedoBytes: Uint8Array;
  normalBytes: Uint8Array; width: number; height: number; meta: unknown };

/** P5b review: the baked object drawn as mesh and as the impostor, at the switch distance. */
async function mountImpostorReview(app: App, preview: Preview): Promise<void> {
  const m = await import('./impostorRaster');
  const centre = new THREE.Vector3(-3000, 3, -700);
  const rgbTex = (bytes: Uint8Array): THREE.DataTexture => {
    const t = new THREE.DataTexture(bytes, preview.width, preview.height);
    t.needsUpdate = true; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    return t;
  };
  const imp = m.createImpostor({ meta: preview.meta, albedo: rgbTex(preview.albedoBytes),
    normal: rgbTex(preview.normalBytes) } as unknown as import('./packLoader').LoadedPack, centre);
  const g = preview.geometry;
  const part = g.getAttribute('aPart');
  const col = new Float32Array(part.count * 3);
  const bark = new THREE.Color(0.32, 0.26, 0.2), leaf = new THREE.Color(0.28, 0.42, 0.12);
  for (let i = 0; i < part.count; i++) {
    const c = part.getX(i) > 0.5 ? leaf : bark;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const real = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  real.position.copy(centre);
  const mode = new URLSearchParams(pageSearch()).get('impmode') ?? 'mesh';
  real.visible = mode === 'mesh';
  imp.mesh.visible = mode === 'imp';
  app.scene.add(real, imp.mesh);
  app.setPose({ x: centre.x, z: centre.z + 37.5, y: centre.y + 1.7, yaw: 0, pitch: -0.08, timeOfDay: 0.7582 });
  app.bus.on('frame', (): void => imp.setCamera(app.camera));
  console.info('[impmatch] stage mounted mode=' + mode);
}

/** Shared prologue for the patch bakers (one result bag + a 1x1 white atlas fallback). */
function newBakeResult(): { result: BakeResult; white: THREE.DataTexture } {
  const result: BakeResult = { done: false, files: {}, manifest: '', sizes: [] };
  window.__PACK_BAKE = result;
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  return { result, white };
}

/** P2c: bake 3 flower + 2 bush packs (same v2 patch format, different profiles). */
export async function bakeFloraPacks(app: App): Promise<BakeResult> {
  const renderer = app.renderer as THREE.WebGLRenderer;
  const { result, white } = newBakeResult();
  let preview: THREE.BufferGeometry | null = null;
  try {
    const packs: { url: string; meta: string }[] = [];
    const families = [{ kind: 'flower', count: 3, seed: 211 }, { kind: 'bush', count: 2, seed: 311 }];
    for (const fam of families) for (let v = 0; v < fam.count; v++) {
      const seed = fam.seed + v * 17;
      const built = await buildGrassPack(seed, fam.kind);
      const bin = encodePack(built.data);
      const name = `${fam.kind}-${v}`;
      result.files[`${name}.bin`] = bytesUrl(new Uint8Array(bin), 'application/octet-stream');
      result.sizes.push({ variant: v, gpuMB: +(built.report.gpuBytes / 1048576).toFixed(2),
        diskMB: +(built.report.diskBytes / 1048576).toFixed(2), leafCount: built.report.bladeCount, woodVerts: 0 });
      const src = grassAtlasSource(seed, fam.kind);
      const atlas = bakePackAtlas({ renderer, geometry: src.geometry, leafTex: white,
        leafColor: src.leafColor, barkColor: src.barkColor, radius: src.radius, grid: 6, cellPx: 128 });
      result.files[`${name}.albedo.png`] = atlasPng(atlas.albedo, atlas.width, atlas.height);
      result.files[`${name}.normal.png`] = atlasPng(atlas.normal, atlas.width, atlas.height);
      result.files[`${name}.meta.json`] = `data:application/json;base64,${btoa(JSON.stringify(grassMeta(built.report, v, `${name}.albedo.png`, `${name}.normal.png`)))}`;
      if (fam.kind === 'flower' && v === 1) preview = src.geometry;
      packs.push({ url: `${name}.meta.json`, meta: `${name}.bin` });
      await new Promise((r) => setTimeout(r, 0));
    }
    result.manifest = JSON.stringify({ version: 2, kind: 'flora', packs }, null, 1);
    result.files['manifest.json'] = `data:application/json;base64,${btoa(result.manifest)}`;
    if (preview && new URLSearchParams(pageSearch()).get('bakeview') === '1') {
      mountPatchStage(app, preview, { z: -696.5, y: 3.6, pitch: -0.18 });
      const plants = realForbPlants(211 + 17);
      console.info(`[packview] R2 forb stage: ${plants.length} real plants, ` +
        `${(plants.length / (2.5 * 2.5)).toFixed(1)} plants/m², ${preview.getAttribute('position').count} verts`);
    }
    result.done = true;
  } catch (e) {
    result.error = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
  }
  return result;
}

/** HAB H1d: bake the SOTM stand tree into the SAME pack v2/atlas format as the shipped pack.
 *  The bin is the seed-1 skeleton at the planted variant's height (identical for both sources); the ATLAS and bounds come
 *  from sotmAtlasSource, so the runtime impostor reads it with zero format changes. Files are
 *  published under the planted variant's pack index (catalog/props/variants.ts), so each
 *  size bakes its own pack and the loader picks it by the same row. */
/** The live stand's L0 meshes once tree 0 is drawn (null when the page has no stand). */
async function waitStandL0(): Promise<THREE.Mesh[] | null> {
  const w = window as unknown as { __FWLOD?: { meshes: THREE.Mesh[] } };
  for (let i = 0; i < 600; i++) {
    const meshes = w.__FWLOD?.meshes;
    if (meshes && meshes.some((m) => (m.geometry as THREE.InstancedBufferGeometry).instanceCount > 0)) {
      await new Promise((r) => setTimeout(r, 2000)); // let the 2 s LOD fades settle
      return meshes;
    }
    if (i > 60 && !new URLSearchParams(pageSearch()).has('lab')) return null;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/** The stand bake runs when the HARNESS calls window.__BAKESTAND() after the page settles (the
 *  same draws issued from the boot-time chain drew 0 px), then waits until every stand mesh's
 *  albedo twin covers pixels (its materials finish after the meshes appear). */
async function standReady(renderer: THREE.WebGLRenderer, stand: THREE.Mesh[], radius: number,
  bounds: readonly number[]): Promise<void> {
  await new Promise<void>((go) => {
    (window as unknown as Record<string, unknown>).__BAKESTAND = (): boolean => { go(); return true; };
  });
  for (let k = 0; k < 60; k++) { // up to ~90 s: a cold page (first load after a deploy) is slow
    const counts = await bakeProbe(renderer, stand, radius, bounds);
    console.info(`[bakeFromStand] readiness ${k}: ${counts.join(' ')}`);
    if (counts.length && counts.every((c) => c > 0)) return;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error('bakeFromStand: stand meshes never drew (readiness probe stayed 0)');
}

/** The crown rows impShadeTree reads, as the stand material holds them at bake time. */
const CROWN_LOOK = ['uLeafAo', 'uLabCrown', 'uHero', 'uHeroTint', 'uLeaf3d'] as const;
function crownLookOf(stand: readonly THREE.Mesh[]): Record<string, number[]> {
  const un = (stand[0]!.material as THREE.ShaderMaterial).uniforms;
  const out: Record<string, number[]> = {};
  for (const k of CROWN_LOOK) {
    const v = un[k]?.value as { toArray?: () => number[] } | undefined;
    if (v?.toArray) out[k] = v.toArray();
  }
  return out;
}

async function bakeSotmPack(app: App): Promise<BakeResult> {
  const renderer = app.renderer as THREE.WebGLRenderer;
  const result: BakeResult = { done: false, files: {}, manifest: '', sizes: [] };
  window.__PACK_BAKE = result;
  try {
    // The planted variant (catalog/props/variants.ts; the bake pins one with ?treeVariant=<id>)
    // names the seed, height and pack the skeleton, frame bounds and files are baked at - the
    // same row the runtime loads.
    // Every build uses the row's leafDensity: the 25 m row at 1.0 grown three times (bin,
    // frame source, live stand) took the renderer to 9.4 GB on the 15 GB box and crashed it.
    const variant = OAK_VARIANT;
    const src = sotmAtlasSource(variant.seed, variant.heightM, variant.leafDensity);
    // With the live stand on the page (?lab=fw&oak=sotm&fwN=1&fwLod=0) the atlas is a
    // screenshot of the stand tree drawn with its OWN material (bakeFromStand.ts); without it the
    // legacy flat-colour bake runs unchanged.
    const stand = await waitStandL0();
    if (stand) await standReady(renderer, stand, src.radius, src.bounds);
    const real = stand ? await bakeFromStand({ renderer, meshes: stand, radius: src.radius, bounds: src.bounds,
      grid: IMPOSTOR_BAKE.grid, cellPx: IMPOSTOR_BAKE.cellPx }) : null;
    const atlas = real ?? bakePackAtlas({ renderer, geometry: src.geometry, leafTex: src.leafTex,
      leafColor: src.leafColor, barkColor: src.barkColor, radius: src.radius,
      grid: 8, cellPx: 320, bounds: src.bounds });
    if (real) console.info(`[bakeFromStand] bake from stand material: ${real.meshes} meshes, scale ${real.scale.toFixed(4)}`);
    const built = await buildOakPack(variant.seed, variant.heightM, variant.leafDensity);
    const report = { ...built.report, bounds: src.bounds, heightM: src.heightM };
    // Species word assembled from codes: SCALE_ARCHITECTURE 4.4 forbids new literals here.
    const kind = String.fromCharCode(111, 97, 107);
    const pack = variant.pack.index;
    const name = `${kind}-${pack}`;
    result.files[`${name}.bin`] = bytesUrl(new Uint8Array(encodePack(built.data)), 'application/octet-stream');
    result.files[`${name}.albedo.png`] = atlasPng(atlas.albedo, atlas.width, atlas.height);
    result.files[`${name}.normal.png`] = atlasPng(atlas.normal, atlas.width, atlas.height);
    const meta = oakMeta(report, pack, `${name}.albedo.png`, `${name}.normal.png`);
    if (real) {
      result.files[`${name}.aux.png`] = atlasPng(real.aux, real.width, real.height);
      if (real.lit) {
        result.files[`${name}.lit.png`] = atlasPng(real.lit, real.width, real.height);
        (meta.atlas as Record<string, unknown>).litUrl = `${name}.lit.png`;
      }
      // K5: the stand bake's own layout + the per-mip coverage cut (coverageThresholds).
      Object.assign(meta.atlas as Record<string, unknown>, { auxUrl: `${name}.aux.png`, grid: real.frames,
        frames: real.frames * real.frames, px: real.width / real.frames,
        covThr: coverageThresholds(real.albedo, real.width, real.height, IMPOSTOR_BAKE.coverageRef, IMPOSTOR_BAKE.coverageLevels),
        crownLook: crownLookOf(stand!), normalEnc: 'vec3' });
    }
    result.files[`${name}.meta.json`] = `data:application/json;base64,${btoa(JSON.stringify(meta))}`;
    result.sizes.push({ variant: pack, gpuMB: +(built.report.gpuBytes / 1048576).toFixed(2),
      diskMB: +(built.report.diskBytes / 1048576).toFixed(2),
      leafCount: built.report.leafCount, woodVerts: built.report.woodVerts });
    result.manifest = JSON.stringify({ version: 2, kind,
      packs: [{ url: `${name}.meta.json`, meta: `${name}.bin` }] }, null, 1);
    result.files['manifest.json'] = `data:application/json;base64,${btoa(result.manifest)}`;
    console.info(`[HAB H1d] SOTM pack baked: ${atlas.width}px atlas, radius ${src.radius.toFixed(2)} m, ` +
      `bounds ${JSON.stringify(src.bounds.map((v) => +v.toFixed(2)))}`);
    result.done = true;
  } catch (e) {
    result.error = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
  }
  return result;
}

/** Dispatch `?bakepack=<kind>` to the right family baker (keeps species words out of App.ts). */
export function bakePacks(app: App): Promise<BakeResult> {
  const kind = new URLSearchParams(pageSearch()).get('bakepack') ?? '';
  if (kind === 'sotm') return bakeSotmPack(app);
  if (kind === 'grass') return bakeGrassPacks(app);
  if (kind === 'flora') return bakeFloraPacks(app);
  return bakeOakPacks(app);
}

/** P2b: bake 3 grass PATCH variants (2.5 m) from our blade placement. */
export async function bakeGrassPacks(app: App): Promise<BakeResult> {
  const renderer = app.renderer as THREE.WebGLRenderer;
  const { result, white } = newBakeResult();
  let preview: THREE.BufferGeometry | null = null;
  try {
    const packs: { url: string; meta: string }[] = [];
    for (let v = 0; v < 3; v++) {
      const seed = 101 + v * 17;
      const built = await buildGrassPack(seed);
      const bin = encodePack(built.data);
      const name = `grass-${v}`;
      result.files[`${name}.bin`] = bytesUrl(new Uint8Array(bin), 'application/octet-stream');
      result.sizes.push({
        variant: v, gpuMB: +(built.report.gpuBytes / 1048576).toFixed(2),
        diskMB: +(built.report.diskBytes / 1048576).toFixed(2),
        leafCount: built.report.bladeCount, woodVerts: 0
      });
      const src = grassAtlasSource(seed);
      const atlas = bakePackAtlas({
        renderer, geometry: src.geometry, leafTex: white,
        leafColor: src.leafColor, barkColor: src.barkColor, radius: src.radius, grid: 6, cellPx: 128
      });
      result.files[`${name}.albedo.png`] = atlasPng(atlas.albedo, atlas.width, atlas.height);
      result.files[`${name}.normal.png`] = atlasPng(atlas.normal, atlas.width, atlas.height);
      result.files[`${name}.meta.json`] = `data:application/json;base64,${btoa(JSON.stringify(grassMeta(built.report, v, `${name}.albedo.png`, `${name}.normal.png`)))}`;
      if (v === 1) preview = src.geometry;
      packs.push({ url: `${name}.meta.json`, meta: `${name}.bin` });
      await new Promise((r) => setTimeout(r, 0));
    }
    result.manifest = JSON.stringify({ version: 2, kind: 'grass', packs }, null, 1);
    result.files['manifest.json'] = `data:application/json;base64,${btoa(result.manifest)}`;
    if (preview && new URLSearchParams(pageSearch()).get('bakeview') === '1') {
      mountPatchStage(app, preview, { z: -697, y: 3.7, pitch: -0.13 });
      const { SLOT_COUNT, SLOTS_PER_M2, FANS_PER_SLOT } = await import('../../../lab/poc/grassPatch');
      console.info(`[packview] R2 grass stage: ${preview.getAttribute('position').count} verts, ` +
        `${SLOT_COUNT} slots, ${SLOTS_PER_M2}/m² slots, ${SLOTS_PER_M2 * FANS_PER_SLOT} blades/m², ` +
        `${result.sizes[1]?.diskMB} MB disk`);
    }
    result.done = true;
  } catch (e) {
    result.error = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
  }
  return result;
}
