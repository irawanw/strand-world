/* instLayout.ts - the interleaved instance-record layout shared by every instance-drawn
 * vegetation family (Props: trees/palms, Plants: flowers, Blades: grass). 13 floats per
 * instance: xz(2) + cuts(3) + rotTilt(4) + params(3) + birth(1). The GPU vertex shader
 * (tree.vert.glsl / blade shaders) reads these same offsets, so this is the single source
 * of truth for the CPU->GPU instance contract (SCALE_ARCHITECTURE 4.3: one layout, no
 * family re-implements it).
 * Inputs: none (a compile-time layout). Outputs: the `I` offset table.
 * Invariants: STRIDE is the float count; every writer fills exactly these slots.
 * How to change safely: change a slot here AND every shader that reads it in the same commit;
 * never add a per-family copy of these numbers. */
export const I = { XZ: 0, CUTS: 2, ROT: 5, PARAMS: 9, BIRTH: 12, STRIDE: 13 } as const;
