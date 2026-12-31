/* terrainBumpTsl.ts - GROUND-V2 B3 REDO: mid-scale scanned hummocks, ONE field.
 * Purpose: make the ground surface itself bumpy up close (user: "we need more
 * bump terrain even in close not just far texture") by displacing near geometry
 * with a 5 m-period sample of `detail.webp`'s B channel (the scanned height of
 * the winning material(s)) and deriving the hummock normal from the SAME field
 * with 3 finite-difference taps. No POM, no procedural noise stacks.
 * Inputs: world XZ, the splat's ranked ids/weights, camera distance + height,
 * and TERRAIN_TSL's detail array / dispAmp table (from config/materials.ts).
 * Outputs: signed displacement in metres; unit hummock normal in world space.
 * Invariants: per-layer amplitude is `dispAmpM` in config, period is
 * GROUND_BUMP_V1.periodM, fade 40-60 m and camera high cut 60 m (R9 + fly650
 * cost). CPU twin in world/hummock.ts seats plants on the same field.
 * How to change safely: update world/hummock.ts + tools/bake_hummock_table.py
 * together if the period or layer order changes. */
import {
  Fn, If, atan, cameraPosition, clamp, degrees, float, int, length, max, min,
  mix, normalize, smoothstep, vec2, vec3
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { SPLAT_V1 } from '../../config/splat';
import { TERRAIN_TSL } from './terrainSharedTsl';
import { raggedTsl, splatWarpHTsl, splatWarpSTsl } from './noiseTsl';
import { splatTopTsl } from './splatTsl';
import { GROUND_BUMP_V1 } from '../../config/terrain';
import { shoreSampleVertexTsl } from './terrainShoreTsl';

export interface BumpRefs {
  uFineAmp: Node<'float'>;
  uSize: Node<'float'>;
  uOrigin: Node<'vec2'>;
  uCamXZ: Node<'vec2'>;
}

/** One layer's scanned B-channel height at the LARGE period (5 m), explicit
 * low mip (lod 5 of the 1024 map = 32x32 texels), [0,1]. Sampling mip 0 carried
 * the scan's cm-scale detail into the 0.25 m normal differences and turned
 * hummocks into dark 0.3-1 m camo blotches. */
export function hummockSampleTsl(id: Node<'float'>, xz: Node<'vec2'>): Node<'float'> {
  const uv = xz.div(GROUND_BUMP_V1.periodM);
  const tex = TERRAIN_TSL.matDetail.sample(uv).depth(int(id)) as unknown as {
    level(l: Node<'float'>): Node<'vec4'>;
  };
  return tex.level(float(GROUND_BUMP_V1.mipLevel)).z;
}

/** Layer-weighted signed hummock height in metres, same top-4 weights/uv as
 * groundTexBlendTsl uses for the material's micro detail normal. */
export function hummockHeightTsl(
  xz: Node<'vec2'>,
  ids: readonly [Node<'float'>, Node<'float'>, Node<'float'>, Node<'float'>],
  ws: readonly [Node<'float'>, Node<'float'>, Node<'float'>, Node<'float'>]
): Node<'float'> {
  let h: Node<'float'> = float(0);
  let wsum: Node<'float'> = float(0);
  for (let i = 0; i < 4; i++) {
    const w = ws[i]!;
    const amp = TERRAIN_TSL.atDyn('dispAmp', ids[i]!).x;
    h = h.add(hummockSampleTsl(ids[i]!, xz).sub(0.5).mul(amp).mul(w));
    wsum = wsum.add(w);
  }
  return h.div(max(wsum, 1e-4));
}

/** Dominant-layer hummock normal from 3 finite differences of the SAME field
 * (central-ish forward difference at normalStepM), world space. */
export function hummockNormalTsl(xz: Node<'vec2'>, id: Node<'float'>): Node<'vec3'> {
  const s = GROUND_BUMP_V1.normalStepM;
  const amp = TERRAIN_TSL.atDyn('dispAmp', id).x;
  const h0 = hummockSampleTsl(id, xz);
  const hx = hummockSampleTsl(id, xz.add(vec2(s, 0)));
  const hz = hummockSampleTsl(id, xz.add(vec2(0, s)));
  const k = amp.div(s).mul(GROUND_BUMP_V1.normalGain);
  return normalize(vec3(hx.sub(h0).mul(k).negate(), 1, hz.sub(h0).mul(k).negate()));
}

/** Shore SDF gate (planner 11:05): `shoreSample().y` is signed distance to the
 * coast, POSITIVE offshore (lib/shore.glsl), so `-sdf` is metres inland.
 * 0 at sea and on the waterline, 1 by GROUND_BUMP_V1.shoreBandM inland:
 * hummocks never move the foam line, wet band or sand width. */
export function shoreHummockGateTsl(sdf: Node<'float'>): Node<'float'> {
  return smoothstep(float(0), float(GROUND_BUMP_V1.shoreBandM), sdf.negate());
}

/** Fragment-side hummock normal, gated by view depth so far pixels skip the
 * 3 taps; returns vec3(0,1,0) beyond farM (the caller fades by the same band). */
export const hummockNormalFadeTsl = Fn(
  ([xz, id, viewZ]: [Node<'vec2'>, Node<'float'>, Node<'float'>]) => {
    const out = vec3(0, 1, 0).toVar();
    If(viewZ.lessThan(GROUND_BUMP_V1.farM), () => {
      out.assign(hummockNormalTsl(xz, id));
    });
    return out;
  }
);

/** THE vertex displacement: evaluated on ALL nodes within 60 m (the fine 0.25 m
 * node plus the next CDLOD ring), faded 40-60 m, gated by 3D distance and by
 * camera height above ground (> 60 m = fly650, zero cost). */
export function vertexHummockTsl(
  r: BumpRefs,
  gridN: number,
  tex: Node<'vec2'>,
  own: Node<'vec4'>,
  xz: Node<'vec2'>,
  sampleHeight: (uv: () => Node) => Node<'vec4'>
): Node<'float'> {
  return Fn(() => {
    const out = float(0).toVar();
    const camAbove = cameraPosition.y.sub(own.r);
    const camD3 = length(vec3(xz.sub(r.uCamXZ), camAbove.negate()));
    If(camD3.lessThan(GROUND_BUMP_V1.farM), () => {
      // vertex splat: same rules/weights as buildSplat in fragment
      const du = float(1).div(gridN);
      const hx = sampleHeight(() => tex.add(vec2(du, 0))).r;
      const hz = sampleHeight(() => tex.add(vec2(0, du))).r;
      const grad = vec2(hx.sub(own.r), hz.sub(own.r)).mul(gridN - 1).div(r.uSize);
      const slopeDeg = degrees(atan(length(grad)));
      const fld = TERRAIN_TSL.field.sample(xz.mul(TERRAIN_TSL.fieldInv).add(0.5));
      const forest = fld.y.mul(
        float(1).sub(smoothstep(TERRAIN_TSL.forestSlope.x,
          TERRAIN_TSL.forestSlope.x.add(TERRAIN_TSL.forestSlope.y), slopeDeg))
      );
      const nearM = TERRAIN_TSL.raggedP.x, farM = TERRAIN_TSL.raggedP.y;
      const ruleSlope = slopeDeg.add(TERRAIN_TSL.warpA.x.mul(splatWarpSTsl(xz)))
        .add(TERRAIN_TSL.ragged.x.mul(raggedTsl(xz, 0, nearM, farM)));
      const seaFade = smoothstep(SPLAT_V1.warp.heightFadeM[0], SPLAT_V1.warp.heightFadeM[1], own.r);
      const ruleHeight = own.r.add(TERRAIN_TSL.warpA.y.mul(seaFade).mul(splatWarpHTsl(xz)))
        .add(TERRAIN_TSL.ragged.y.mul(raggedTsl(xz, 137, nearM, farM)));
      const ruleCurv = clamp(own.a.add(TERRAIN_TSL.ragged.z.mul(raggedTsl(xz, 411, nearM, farM))), -1, 1);
      const ruleMoist = clamp(fld.x.add(TERRAIN_TSL.ragged.w.mul(raggedTsl(xz, 733, nearM, farM))), 0, 1);
      const top = splatTopTsl(ruleSlope, ruleHeight, ruleCurv, ruleMoist, forest, TERRAIN_TSL);
      const ids: [Node<'float'>, Node<'float'>, Node<'float'>, Node<'float'>] =
        [top.ids.x, top.ids.y, top.ids.z, top.ids.w];
      const ws: [Node<'float'>, Node<'float'>, Node<'float'>, Node<'float'>] =
        [top.ws.x, top.ws.y, top.ws.z, top.ws.w];
      const distanceFade = float(1).sub(smoothstep(GROUND_BUMP_V1.nearM, GROUND_BUMP_V1.farM, camD3));
      const ex = min(xz.x.sub(r.uOrigin.x), r.uOrigin.x.add(r.uSize).sub(xz.x));
      const ez = min(xz.y.sub(r.uOrigin.y), r.uOrigin.y.add(r.uSize).sub(xz.y));
      // Only the 0.25 m fine node needs the edge fade; CDLOD nodes already
      // geomorph to their parents and sample the same field on both lattices.
      const edge = mix(float(1), smoothstep(0, GROUND_BUMP_V1.edgeFadeM, min(ex, ez)), r.uFineAmp);
      // Same shore SDF gate as the fragment normal (vertex variant uses the
      // no-coast sentinel when outside the baked shore window).
      const shoreGate = shoreHummockGateTsl(shoreSampleVertexTsl(xz).y);
      out.assign(hummockHeightTsl(xz, ids, ws).mul(distanceFade).mul(edge).mul(shoreGate));
    });
    return out;
  })();
}
