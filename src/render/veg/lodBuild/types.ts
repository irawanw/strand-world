/* types.ts - the data contract of the generic LOD builder.
 * Purpose: describe a kind's INPUT (connected meshes + repeated elements + wind axes) and
 *   OUTPUT (K merged levels with a screen error) with typed arrays only. A kind is catalog
 *   DATA, never a code branch: no kind/species name appears in this file's code.
 * Inputs: none (compile-time contract). Outputs: the interfaces below.
 * Invariants: every array is plain and transferable (worker-safe); idx is ALWAYS Uint32,
 *   even under 65k vertices, so no consumer needs a second index code path.
 * How to change safely: a contract change is a builder version bump (docs + tests), because
 *   the worker cache key includes the builder version. */
import type { WindAxes } from '../../shared/windAxes';

/** One connected indexed mesh: wood, a stem, a rock body, an animal torso. */
export interface ConnectedPart {
  /** 3 floats per vertex. */
  pos: Float32Array;
  /** 3 floats per vertex. */
  nrm: Float32Array;
  /** 2 floats per vertex. */
  uv: Float32Array;
  /** 3 indices per triangle, into the arrays above. */
  idx: Uint32Array;
  /** 1 float per vertex: the scaffold node id, used to look up the wind axis. */
  node: Float32Array;
}

/** One set of repeated small pieces: leaves, blades, petals, pebbles. */
export interface ElementSet {
  /** 3 per element, centre in the connected part's space. */
  p: Float32Array;
  /** 4 per element, orientation quaternion (x, y, z, w). */
  q: Float32Array;
  /** 1 per element. */
  size: Float32Array;
  /** 1 per element, id into KindParts.templates. */
  tmpl: Uint16Array;
  /** 1 per element, wind axis id. */
  axis: Float32Array;
  /** 2 per element: light, rank. */
  extra: Float32Array;
}

/** Outline of an element at each tier (tier 0 = finest): a flat xy polygon, 2 floats/point. */
export interface ElementTemplate {
  outline: [Float32Array, ...Float32Array[]];
}

/** Everything a kind hands the builder. The catalog row supplies every number. */
export interface KindParts {
  connected: ConnectedPart[];
  elements: ElementSet[];
  templates: ElementTemplate[];
  axes: WindAxes | null;
}

/** Per-level tuning, all indexed by level k (0 = finest). */
export interface LodBuildCfg {
  levelCount: number;
  /** Screen error target at each level's near edge, metres (meshopt absolute error, element size). */
  errorM: readonly number[];
  /** Connected-triangle fraction kept at each level (1 = full). */
  keepFrac: readonly number[];
  /** Element template tier used at each level. */
  tier: readonly number[];
  /** Max survivor growth (the volume rule); a level needing more becomes the floor. */
  maxGrowth: number;
  /** meshopt weights for [nrm.xyz, uv.xy]. */
  attrWeights: readonly number[];
  /** Metres per pixel at each level's near edge, for the element error. */
  pxM: readonly number[];
}

/** One level's merged geometry. Every array is parallel; aPart 0 = connected, 1 = element. */
export interface MergedArrays {
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array;
  aPart: Float32Array;
  aAxis: Float32Array;
  aLight: Float32Array;
  aRank: Float32Array;
  idx: Uint32Array;
}

export interface KindLevel {
  k: number;
  geo: MergedArrays;
  /** Screen error of this level, metres. */
  errorM: number;
  tris: number;
  elements: number;
  connectedTris: number;
}
