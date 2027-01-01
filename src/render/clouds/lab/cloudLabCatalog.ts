/* cloudLabCatalog.ts - the Cloud Lab cloud families as data.
 * Purpose: the shape sizes and extinction constants the form generator, field
 * bake and layer pass share, ported from Cloud Lab engine/library.mjs (MIT,
 * Copyright (c) 2026 Lovis Odin). Rendering reads the same family record.
 * Units: span and centre are kilometres in the cloud-local frame; extinction is
 * 1/km at density 0 (multiplied by CLOUD_LAB_V1.density at bake/trace time).
 * Invariants: `kind` selects the generator and the shader's structure() branch;
 * 5 and 7 are the blanket families (mirrored horizontal repeat, no edge wall).
 * How to change safely: a new family needs a matching recipe in cloudLabForm.ts
 * before it can be selected in config/cloudLab.ts. */
export type CloudLabFamily =
  | 'cumulus'
  | 'cumulonimbus'
  | 'cirrus'
  | 'lenticular'
  | 'mammatus'
  | 'stratocumulus'
  | 'supercell'
  | 'sea'
  | 'bank';

export interface CloudLabCloud {
  /** Shader structure() branch. */
  readonly kind: number;
  readonly name: string;
  /** Volume extents in km: x width, y height, z depth. */
  readonly span: readonly [number, number, number];
  /** Volume centre Y in km (the shader's texture-space origin). */
  readonly centre: number;
  /** Extinction at density 1, 1/km. */
  readonly extinction: number;
}

export const CLOUD_LAB_CLOUDS: Readonly<Record<CloudLabFamily, CloudLabCloud>> = {
  cumulus: { kind: 0, name: 'Cumulus', span: [11.6, 7.5, 11.6], centre: 2, extinction: 36 },
  cumulonimbus: { kind: 1, name: 'Cumulonimbus', span: [21, 14, 17], centre: 5, extinction: 24 },
  cirrus: { kind: 2, name: 'Cirrus', span: [24, 9, 17], centre: 3, extinction: 2.25 },
  lenticular: { kind: 3, name: 'Lenticular', span: [16, 8, 12], centre: 2, extinction: 19 },
  mammatus: { kind: 4, name: 'Mammatus', span: [21, 9, 21], centre: 2.2, extinction: 19 },
  stratocumulus: { kind: 5, name: 'Stratocumulus', span: [21, 6, 21], centre: 1.1, extinction: 20 },
  supercell: { kind: 6, name: 'Supercell', span: [23, 12, 21], centre: 3.3, extinction: 27 },
  /** far towers in a row, for a horizon; its own kind number would only repeat cumulus' */
  bank: { kind: 0, name: 'Cumulus bank', span: [48, 8, 13], centre: 2.4, extinction: 14 },
  sea: { kind: 7, name: 'Sea of clouds', span: [24, 7, 24], centre: 1.3, extinction: 21 }
};

/** Field/light volume dimensions from Cloud Lab: coverage x height x depth. */
export const CLOUD_LAB_FORM_GRID: readonly [number, number, number] = [112, 80, 112];
export const CLOUD_LAB_FIELD_SIZE: readonly [number, number, number] = [160, 112, 160];
export const CLOUD_LAB_LIGHT_SIZE: readonly [number, number, number] = [96, 72, 96];
export const CLOUD_LAB_CELLS_SIZE = 96;
