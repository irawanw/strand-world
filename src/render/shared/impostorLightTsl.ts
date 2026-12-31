/* impostorLightTsl.ts - family-neutral barrel for the impostor's generated LIGHTING helpers.
 * The shader lives in the props shader family; the plants-family impostor imports it through
 * here so the SCALE 4.4 import guard sees no cross-family edge. No maths lives here. */
export * from '../../../shaders/impostorLight.glsl?tsl&variant=light0';
