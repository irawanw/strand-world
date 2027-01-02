/* materialLibrary.ts - load the ground material arrays and publish them.
 * Purpose: one System that fetches the packed CC0 material set at startup and
 * writes it into the shared `U.uMatAlbedo` / `uMatDetail` / `uMatSRAO` slots, so the
 * terrain shader - and later PV's props - sample the same layers.
 * Inputs: the device's max anisotropy (a WebGL capability or a WebGPU device limit -
 * the caller asks its backend) and `params` (telemetry only).
 * Outputs: the three bound DataArrayTextures + `params.mat` describing what is
 * live (layers, texel size, MB, and whether it is the real pack or the stand-in),
 * which `__STRAND.info()` reports so a screenshot can be traced to a material set,
 * plus `sliceMeanCol()` - the measured mean of ONE array slice, which PV-b2's moss
 * tufts need to take the ground's grain without its brightness.
 * Invariants: the uniforms ALWAYS hold a DataArrayTexture with MATERIALS_V1.length
 * layers - either the pack or the tint stand-in - so a sampler is never null and
 * a missing pack degrades the LOOK, never the frame. `ready` resolves either way:
 * a world without textures is still a world, and shots must not hang on a 404.
 * How to change safely: this is the only owner of the two slots; a second writer
 * would make the terrain and the props disagree about what the ground is made of. It
 * also calls `refreshGroundTables()` after every publish: the GroundTables uniform
 * buffer holds a COPY of the means and variant pivots, so a re-pack that skipped it
 * would keep the old far colours on screen (and the stand-in on dispose would keep the
 * pack's).
 * See also: src/render/materials/README.md, docs/ARCHITECTURE.md. */
import * as THREE from 'three';
import { refreshGroundTables } from './groundTables';
import { MATERIAL_COUNT, MATERIALS_V1 } from '../../config/materials';
import {
  MATERIAL_SLICE_IDS,
  identityVariants,
  variantColour,
  variantTable
} from '../../config/materialVariants';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import {
  arrayBytes,
  createFallbackArrays,
  layerMeans,
  loadMaterialArrays,
  type MaterialArrays
} from './materialArrays';
import { takeEarly } from '../../core/early';
import { U } from '../shared/uniforms';

/* The per-SLICE measured means of the pack that is live, kept for readers that
 * need one slice's colour ( a moss tuft normalises the grain it borrows by
 * the mean of that slice). `sliceMeans` is null until the pack publishes. */
let sliceMeans: { x: number; y: number; z: number }[] | null = null;

/** The measured LINEAR albedo mean of one array slice, or null before the pack
 * loads and for a slice the live pack does not carry. Never write it here:
 * `publish()` is the only owner. */
export function sliceMeanCol(slice: number): { x: number; y: number; z: number } | null {
  return sliceMeans?.[slice] ?? null;
}

/** Write the variant pivot tables (uMatVarGain/uMatVarBias) from a measured mean
 * set. Both publish() and dispose() end in the same three lines; one copy here so
 * the stand-in can never drift from the pack. */
function publishVariantColours(...args: Parameters<typeof variantColour>): void {
  const colour = variantColour(...args);
  U.uMatVarGain.value = colour.map((c) => new THREE.Vector3(c.gain.x, c.gain.y, c.gain.z));
  U.uMatVarBias.value = colour.map((c) => new THREE.Vector3(c.bias.x, c.bias.y, c.bias.z));
}

/** The centre texel of every layer, as `id:rrgggb/rough`, read from the CPU bytes
 * (no GPU readback). It is what lets a shot report prove that layer 0
 * really is grass and layer 5 really is cliff rock. */
function digest(a: MaterialArrays): string {
  const alb = arrayBytes(a.albedo);
  const sr = arrayBytes(a.srao);
  const mid = Math.floor(a.size / 2);
  const midSr = Math.floor(a.srSize / 2);
  return a.layers
    .map((l, i) => {
      const o = (i * a.size * a.size + mid * a.size + mid) * 4;
      // roughness lives in the half-size array, so its texel index is different
      const s = (i * a.srSize * a.srSize + midSr * a.srSize + midSr) * 4;
      const hex = [alb[o], alb[o + 1], alb[o + 2]]
        .map((c) => (c ?? 0).toString(16).padStart(2, '0'))
        .join('');
      return `${l.id}:${hex}${Math.round(((sr[s] ?? 0) / 255) * 100)}`;
    })
    .join(' ');
}

class MaterialLibrarySystem implements System {
  readonly name = 'materials';
  readonly ready: Promise<void>;

  private arrays: MaterialArrays | null = null;

  constructor(
    private readonly maxAnisotropy: number,
    private readonly params: Params
  ) {
    this.ready = takeEarly('materials', loadMaterialArrays)
      .then((a) => this.publish(a))
      .catch((e: unknown) => {
        const reason = e instanceof Error ? e.message : String(e);
        console.warn(`materialLibrary: using the tint stand-in (${reason})`);
        this.publish(createFallbackArrays(reason));
      });
  }

  private publish(a: MaterialArrays): void {
    this.arrays = a;
    for (const t of [a.albedo, a.detail, a.srao]) {
      t.anisotropy = Math.min(16, this.maxAnisotropy);
      // 2K scans tiled at 2-8 m - the grazing planes that fill most of a
      // walking frame need the device maximum, not the old 8x cap.
    }
    U.uMatAlbedo.value = a.albedo;
    U.uMatDetail.value = a.detail;
    U.uMatSRAO.value = a.srao;
    // The zero-fetch far pass (ground.glsl past avgToM) draws these instead of the
    // arrays, so they must describe THIS pack, not the default stand-in.
    const means = layerMeans(a);
    sliceMeans = a.fallback ? null : means.col;
    // The far pass and the rules address RULE layers only; the variant slices after
    // them feed uMatVarGain/uMatVarBias, which pivot every scan onto its base layer's
    // measured mean AND per-channel spread (config/materialVariants.ts variantColour),
    // so a hex cell showing another scan of the same ground changes grain, not colour.
    U.uMatAvgCol.value = means.col.slice(0, MATERIAL_COUNT);
    U.uMatAvgRough.value = means.rough.slice(0, MATERIAL_COUNT);
    const variants = !a.fallback && a.layers.length === MATERIAL_SLICE_IDS.length;
    U.uMatVar.value = variants ? variantTable() : identityVariants();
    publishVariantColours(means.col, means.dev, variants);
    // the terrain program reads these two tables from the GroundTables uniform buffer,
    // which is a copy: repack it, or the far ground keeps the previous pack's means.
    refreshGroundTables();
    this.params.mat = {
      layers: a.layers.length,
      size: a.size,
      mb: +(a.bytes / 1e6).toFixed(1),
      pack: a.fallback ? 'fallback' : 'packed',
      reason: a.reason ?? 'ok',
      digest: digest(a)
    };
  }

  update(): void {
    /* the pack is static; nothing per frame */
  }

  dispose(): void {
    this.arrays?.dispose();
    this.arrays = null;
    const standIn = createFallbackArrays('disposed');
    const means = layerMeans(standIn);
    U.uMatAlbedo.value = standIn.albedo;
    U.uMatDetail.value = standIn.detail;
    U.uMatSRAO.value = standIn.srao;
    U.uMatAvgCol.value = means.col;
    U.uMatAvgRough.value = means.rough;
    U.uMatVar.value = identityVariants();
    publishVariantColours(means.col, means.dev, false);
    refreshGroundTables();
  }
}

export function createMaterialLibrary(maxAnisotropy: number, params: Params): System {
  return new MaterialLibrarySystem(maxAnisotropy, params);
}

/** The layer list the shaders index into, for the debug panel. */
export const MATERIAL_LAYERS = MATERIALS_V1.map((m) => m.id);
