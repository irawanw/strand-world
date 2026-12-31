/* waterOptics.ts - the optical water type and the surface response the sea's
 * fragment stages consume: absorption, in-scatter, foam tint, crest SSS, the
 * crest/contact foam thresholds, and the roughness/distortion floors.
 * Purpose: `render/water/waterSurface.ts` writes these into the material's
 * uniforms every frame, so the lil-gui edits apply live.
 * Units: absorption is 1/metre per channel; the rest are dimensionless mixes.
 * Colours are LINEAR-light, the same space as the shaders' outputs.
 * How to change safely: the absorption vector decides the colour of shallow
 * water (the channel absorbed least wins); the foam pair jacBias/jacScale is
 * calibrated against the FFT Jacobian (1 = calm), so it moves with the
 * spectrum's `choppiness`, not alone. */

/** The optical water type: Beer-Lambert absorption per channel - the channel
 * absorbed least is the colour you see through shallow water - the colour the
 * column scatters back, and the tint of a thin bubble film. Ported from
 * ultra-water's `clear` preset (main.js:255), the one the reference ships with;
 * its `turbidity`/`clarity` multiplier is folded into the numbers so there is
 * one knob less. */
export interface OpticsTuning {
  /** Beer-Lambert absorption, 1/m per channel. */
  absorption: [number, number, number];
  /** Linear in-scatter colour: the deep-water body, the in-scattered column and the
   * underside of the surface. */
  scatterColor: [number, number, number];
  /** Linear tint of thin foam - the water colour showing through the bubbles. */
  foamTint: [number, number, number];
}

/** Sub-surface scattering on wave crests (the Atlas formulation the reference
 * ports): `peak` fires when the sun is behind the crest and the eye looks into it
 * (transmitted light through the thin top metre), `view` lifts every crest toward
 * the eye, `diffuse` is the ordinary forward-scatter term. All three multiply
 * `optics.scatterColor`. */
export interface SssTuning {
  peak: number;
  view: number;
  diffuse: number;
}

/** Foam: the crest-breaking threshold on the FFT Jacobian (`jac < bias` means
 * the displacement field is folding over), how fast cover rises past it, the
 * width of the shoreline contact band in metres, and the brightness of the
 * finished bubble layer. The lace itself comes from `render/water/foamTexture.ts`. */
export interface FoamTuning {
  /** Jacobian below which a crest is breaking. */
  jacBias: number;
  /** Cover per unit of Jacobian shortfall. */
  jacScale: number;
  contactBandM: number;
  brightness: number;
}

/** The surface response (the reference's `uOptics.xyz`): the roughness floor a
 * perfectly calm pixel still keeps (the sun is an area light, not a point), the
 * strength of the refraction UV offset, and of the distortion applied to the planar
 * reflection. Both offsets are in screen space, scaled by view depth. */
export interface SurfaceTuning {
  baseRoughness: number;
  refraction: number;
  reflectionDistort: number;
}
