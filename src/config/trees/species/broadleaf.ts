/* oak.ts - OAK3-N5: ALL oak-specific values live here as one species row. The growth, leaf
 * and render stages read only typed rows; no stage imports an OAK_* constant. This file is the
 * template to copy when adding another kind: change rows, not code. */
import { SOTM_ROW_V1 } from '../heroRow';
import { OAK_LAB_LEAF } from '../../oakLab';
import { OAK_PHENOLOGY } from '../phenology';
import type { SotmRow } from '../../../render/veg/tree/grow';
import type { OakLeaf3d } from '../../oakLab';
import type { PhenologyRow } from '../phenology';
import type { Rgb } from '../phenology';

export interface SpeciesRow {
  growth: SotmRow;
  blade: OakLeaf3d;
  phenology: PhenologyRow;
  barkTint: Rgb; // linear multiplier on the scanned bark
}

export const BROADLEAF_SPECIES: SpeciesRow = {
  growth: SOTM_ROW_V1,
  blade: OAK_LAB_LEAF,
  phenology: OAK_PHENOLOGY,
  barkTint: [1, 1, 1],
};
