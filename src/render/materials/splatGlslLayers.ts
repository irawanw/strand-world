/* splatGlslLayers.ts - the layer count the GLSL declares.
 * Purpose: `SPLAT_LAYERS` exists as a GLSL `#define` because a loop bound must be
 * a compile-time constant, and the uniform buffer's members have to match it exactly.
 * The one literal lives in shaders/lib/groundTables.glsl as `GROUND_LAYERS` (
 * the tables and the rule loops share it, and lib/splat.glsl only aliases it), so this
 * reads the number back out of THAT text and TS and GLSL cannot drift: a short member
 * upload is silent at compile time and paints the rules with garbage at draw time.
 * Inputs: the ground-tables chunk source (`?raw`, so no build step and no parsing of
 * the built bundle).
 * Outputs: `SPLAT_GLSL_LAYERS`, or 0 when the #define is missing - which makes
 * groundTables.ts throw rather than bind nothing.
 * How to change safely: adding a material means a config/materials row AND GROUND_LAYERS
 * in groundTables.glsl, in the same commit; the throw is the backstop. */

import groundTablesGlsl from '../../shaders/lib/groundTables.glsl?raw';

const DECL = /#define\s+GROUND_LAYERS\s+(\d+)/;

export const SPLAT_GLSL_LAYERS: number = Number(DECL.exec(groundTablesGlsl)?.[1] ?? 0);
