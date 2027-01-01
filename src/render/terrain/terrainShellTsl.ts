/* terrainShellTsl.ts - PT.14 CP1: far-grass fur shells on the terrain (WebGPU).
 * Purpose: past ~60 m blades are sub-pixel; the shells redraw the coarse far
 * terrain mesh SHELLS times per node (ONE instanced draw per node), each layer
 * offset along the terrain's own normal and alpha-tested by the shell tip field (tsl/shellTipField)
 * STROKE tip field - heights are the terrain's exact heights, so the fur sits
 * on the ground everywhere: fuzzy silhouettes against the sky, fine parallax
 * grain, dark bases under bright tips. Behind `?gsh=1` (config/ground/farShells).
 * Inputs: the terrain template's exported vertex/normal/splat nodes, the shared
 * TERRAIN_TSL tables, the per-node uniform bag (shared VALUES with the terrain
 * material of the same node - terrainNodeStore.syncShell mirrors them).
 * Outputs: a template whose make() clones one shell material per CDLOD node.
 * Invariants: ONE graph shared by every clone (the terrain material's rule -
 * a graph per node measured minutes of WGSL builds); the shell vertex reuses
 * buildVertex/buildNormal verbatim (no second height sampler to drift);
 * layers keep where tip x grassWeight x band >= k (k = layer height fraction).
 * How to change safely: tunables in config/ground/farShells.ts; if the vertex
 * normal sampling ever disagrees with the terrain's, fix buildNormal, once. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Discard, Fn, If, cameraPosition, clamp, cos, float, instanceIndex, mix, sin, smoothstep, uniform, varying, vec2, vec3
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { grassCoverTsl, litGroundTsl } from '../tsl/terrainShadeTsl';
import { FAR_SHELL_V1, FAR_SHELL_TILE_M, FAR_SHELL_BLADE_MEAN } from '../../config/ground/farShells';
import { createShellTexture } from '../tsl/shellTipField';
import {
  TERRAIN_SKY, bind, bindTemplate, buildNormal, buildSplat, buildVertex, makeNodeUniforms, makeRefs, texRef
} from './terrainMaterialTsl';
import type { TerrainNodeUniforms } from './terrainMaterial';

/** The per-node uniform slots a shell clone shares VALUES with its terrain node. */
const SHARED_KEYS = [
  'uOrigin', 'uSize', 'uMorph', 'uArrive', 'uMorphCam', 'uMorphSplit', 'uSkirtH', 'uCamXZ', 'uEdgeBlend',
  'uHeight', 'uHeightParent', 'uNormalFull', 'uNormalMid', 'uNormalLow'
] as const;

export interface TerrainShellMade {
  mat: MeshBasicNodeMaterial;
  u: TerrainNodeUniforms & { uTip: { value: THREE.Texture } };
}

export interface TerrainShellTemplateTsl {
  /** per-node shell material; copies the terrain node's slot VALUES (the store
   *  re-mirrors them whenever the terrain writes - see TerrainNodeStore.syncShell) */
  make(terrainMat: THREE.Material): TerrainShellMade;
  readonly shells: number;
}

const SHELL_DBG = typeof location === 'undefined' ? 0
  : Number(new URLSearchParams(pageSearch()).get('gshDbg') ?? 0);

export function createTerrainShellTemplate(opts: { shells: number; heightM: number }): TerrainShellTemplateTsl {
  const refs = makeRefs();
  const base = buildVertex(refs, false);
  const uShells = uniform(float(opts.shells));
  const uShellH = uniform(float(opts.heightM));
  // layer fraction k = (instance+1)/SHELLS; offset along the vertex-stage normal
  const k = float(instanceIndex).add(1).div(uShells);
  const vK = varying(k, 'vK');
  // PT.14 CP2: per-layer UV rotation (37 deg/layer) so tuft blobs never stack
  const ang = float(instanceIndex).mul(0.6458);
  const vRot = varying(vec2(cos(ang), sin(ang)), 'vRot');
  const nrmV = buildNormal(refs, base.tex, base.worldVertex).n;
  const pos = base.worldVertex.add(nrmV.mul(k.mul(uShellH)));

  const mean = FAR_SHELL_BLADE_MEAN;
  const bladeMean = vec3(mean[0], mean[1], mean[2]);
  const [in0, in1] = FAR_SHELL_V1.bandInM;
  const [out0, out1] = FAR_SHELL_V1.bandOutM;
  const frag = Fn(() => {
    const tip = texRef('uTip', () => base.vWorld.xz.div(FAR_SHELL_TILE_M));
    // PT.14 CP2: second octave at 0.37x tile scale, UV rotated per layer -
    // same-size repeating blobs were the CP1 read. Mixed coverage+jitter.
    const w2 = base.vWorld.xz;
    const rot = vec2(w2.x.mul(vRot.x).sub(w2.y.mul(vRot.y)), w2.x.mul(vRot.y).add(w2.y.mul(vRot.x)));
    const tip2 = texRef('uTip', () => rot.div(FAR_SHELL_TILE_M * 0.37));
    const tipR = mix(tip.r, tip2.r, 0.5);
    const tipG = mix(tip.g, tip2.g, 0.5);
    const d = cameraPosition.xz.sub(base.vWorld.xz).length();
    // PT.14 CP2: inner fade widened (80-160 m, no band line at the crown);
    // outer fade is k-weighted so the top layers die first, not all at once.
    const band = smoothstep(float(in0), float(in1), d)
      .mul(float(1).sub(smoothstep(float(out0), float(out1), d).mul(vK)));
    // Coverage, not per-texel tip: at 100-600 m a pixel spans many texels, so the
    // (mipmapped) sample is the AREA-AVERAGED tip height; x3 remaps the sparse
    // stroke coverage (floor+strokes ~0.04-0.2) onto the layer fractions.
    const pre = clamp(tipR.mul(3), 0, 1).mul(band);
    if (SHELL_DBG === 2) return vec3(pre, tipG, vK);
    // Cheap pre-discard BEFORE the splat/normal/lit work: keep = pre*gd <= pre,
    // so pre below the layer threshold can never survive (gd <= 1). This is the
    // c1 fps fix (shells cost 37.5 -> 22 fps with the full fragment up front).
    // Threshold at 0.55k: keep is a mip-AREA average (smooth), so the literal
    // keep<k starves the upper layers and the visible k=0.5 layer tint-matches
    // the far sward (measured: blkstd x1.01). 0.55 lets tips show where cover is real.
    If(pre.lessThan(vK.mul(0.55)), () => { Discard(); });
    const { n, landSlopeDeg } = buildNormal(refs, base.vTex, base.vWorld);
    const splat = buildSplat(refs, base, landSlopeDeg);
    const gd = grassCoverTsl(splat.ids, splat.ws, TERRAIN_TSL, splat.ruleMoist).mul(float(1).sub(splat.soil))
      .mul(float(1).sub(smoothstep(float(24), float(32), landSlopeDeg))); // rock faces wear no fur
    const keep = pre.mul(gd);
    if (SHELL_DBG === 1) return vec3(keep, band, gd);
    if (SHELL_DBG === 3) return vec3(1, 0, 1); // coverage probe: magenta where a shell fragment lands
    If(keep.lessThan(vK.mul(0.55)), () => { Discard(); });
    // Dark bases, BRIGHT tips (past the terrain mean): the far sward already
    // paints the blade mean, so a shell tinted like it is invisible - the fur
    // reads as the contrast between layers. G is per-tuft colour jitter.
    const aoK = mix(float(0.38), float(1.25), vK);
    const albedo = bladeMean.mul(aoK).mul(mix(float(0.72), float(1.28), tipG)).mul(0.88);
    return litGroundTsl(base.vWorld, n, base.vViewZ, albedo, float(0.95), float(1),
      TERRAIN_TSL, TERRAIN_SKY, n, false);
  });

  const tipTex = createShellTexture(true); // STROKE mode (real blade strokes)
  // This instance only: mipmapped sampling averages strokes over the pixel
  // footprint at distance (the GLSL shell keeps its fixed-LOD texture).
  tipTex.minFilter = THREE.LinearMipmapLinearFilter;
  tipTex.generateMipmaps = true;
  tipTex.needsUpdate = true;
  const template = new MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
  // layers sit centimetres over the terrain: pull them toward the camera in
  // depth so grazing views don't z-fight them under the ground itself
  template.polygonOffset = true;
  template.polygonOffsetFactor = -2;
  template.polygonOffsetUnits = -2;
  template.positionNode = pos;
  template.colorNode = frag() as Node<'vec3'>;
  bindTemplate(template); // the terrain slots (defaults; clones take live values)
  bind(template, 'uTip', tipTex);

  return {
    shells: opts.shells,
    make(terrainMat: THREE.Material): TerrainShellMade {
      const mat = template.clone();
      const u = { ...makeNodeUniforms(mat), uTip: bind<THREE.Texture>(mat, 'uTip', tipTex) }; // bind defaults first...
      const bag = mat as unknown as Record<string, unknown>;
      const tbag = terrainMat as unknown as Record<string, unknown>;
      for (const key of SHARED_KEYS) bag[key] = tbag[key]; // ...then the terrain node's live values
      bag.uTip = tipTex;
      return { mat, u };
    }
  };
}
