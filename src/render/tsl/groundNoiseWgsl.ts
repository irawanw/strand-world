/* groundNoiseWgsl.ts - the ONE code node of shaders/ground/groundNoise.wgsl.
 * Purpose: three emits a code node once per shader only when it is the same object, so
 * every native ground function includes this one instead of its own copy of the hash.
 * How to change safely: never wrap the source a second time elsewhere. */
import { wgsl } from 'three/tsl';
import src from '../../shaders/ground/groundNoise.wgsl?raw';

export const GROUND_NOISE_WGSL = wgsl(src);
