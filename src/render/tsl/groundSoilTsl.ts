/* groundSoilTsl.ts - GPU twin of world/groundSoil.ts (see that header).
 * Purpose: the bare-soil field for the terrain paint, the far grass and the relief.
 * Inputs: world xz, the splat's rule moisture. Outputs: the signed soil field and soil 0..1 (the hollow: shaders/ground/groundReliefLib.wgsl).
 * Invariants: the same octaves, offsets and hash as the CPU, or blades stand on stones.
 * How to change safely: GROUND_SOIL_V1 only; formula changes go to both twins. */
import { Fn, float, floor, length, max, mix, smoothstep, step, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { GROUND_SOIL_V1 as S } from '../../config/ground/groundSurface';
import { hash22Tsl } from './hashTsl';
import { gNoiseTsl } from './noiseTsl';

const oct = (xz: Node<'vec2'>, k: number): Node<'float'> => {
  const o = S.octaves[k]!;
  return gNoiseTsl(xz.div(o.cellM).add(o.off)).mul(o.w);
};

/** vec2(distance / radius, radius): groundSoil.ts craterAt; (9, 0) without a crater. */
const craterFn = Fn(([xz]: [Node<'vec2'>]) => {
  const c = S.crater;
  const i = floor(xz.div(c.cellM));
  const jit = hash22Tsl(i.add(vec2(101, 57)));
  const pq = hash22Tsl(i.add(vec2(733, 311)));
  const r = float(c.radiusM[0]).add(pq.y.mul(pq.y).mul(c.radiusM[1] - c.radiusM[0]));
  const m = c.radiusM[1] * 1.7;
  const centre = i.mul(c.cellM).add(m).add(jit.mul(c.cellM - 2 * m));
  const none = step(float(c.share), pq.x);
  return mix(vec2(length(xz.sub(centre)).div(r), r), vec2(9, 0), none);
}, { xz: 'vec2', return: 'vec2' });

const soilFn = Fn(([xz, moist]: [Node<'vec2'>, Node<'float'>]) => {
  const s = oct(xz, 0).add(oct(xz, 1)).add(oct(xz, 2));
  const region = gNoiseTsl(xz.div(S.regionM).add(11.3)).sub(0.5);
  const wet = smoothstep(float(S.moist[0]), float(S.moist[1]), moist);
  const cut = mix(float(S.cutDry), float(S.cutWet), wet)
    .add(region.mul(S.regionSwing));
  // open to its ragged rim on dry ground; a damp crater stays under grass
  const crater = s.sub(0.5).mul(1.2).add(1.05).sub(craterFn(xz).x).mul(0.3).sub(wet.mul(0.5));
  return max(s.sub(cut), crater);
}, { xz: 'vec2', moist: 'float', return: 'float' });
/** Signed soil field: > 0 open, < 0 grass, in field units (the paint frays this edge). */
export const soilFieldTsl = (xz: Node<'vec2'>, moist: Node<'float'>): Node<'float'> => soilFn(xz, moist);
/** groundSoil.ts soilAt from that field: 0..1. */
export const soilOpenTsl = (f: Node<'float'>, slopeDeg: Node<'float'>): Node<'float'> =>
  smoothstep(float(-S.edge[0] - S.thinEdge), float(S.edge[1]), f)
    .mul(float(1).sub(smoothstep(float(S.gentleDeg[0]), float(S.gentleDeg[1]), slopeDeg)));
