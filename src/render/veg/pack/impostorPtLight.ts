/* impostorPtLight.ts - the PT oak impostor's relight = the PT leaf MESH material (user 12-18).
 * Purpose: "impostor too dense and dark, should be 90 % same" as the L2 mesh it hands off to.
 *   The blend impostor relit with impShadeSpread - the old SC stand's shadeTree (wrap, crown
 *   AO, heroCrownSun, cloud-shadowed key) - while the PT mesh is a three MeshStandard leaf
 *   (veg/pt/ptMaterials.ts): measured in flowerlab under the game rig, shadows off (the game
 *   draws no three shadow map), the impostor read 0.66x the mesh's luma with 60 % of its
 *   contrast. This is the mesh's own sum, per normal:
 *     direct   D x K x max(n.L, 0) / pi                    (three BRDF_Lambert, intensity 1)
 *     hemi     D x mix(G, S, 0.5 + 0.5 n.y) / pi x ao        (HemisphereLight, leaf ORM ao)
 *     emissive D x K x (0.35 max(-n.L, 0) + 0.3 max(V.-L, 0)^8)   (makeLeafLightNodes)
 *     specular three BRDF_GGX at the leaf ORM's mean roughness; underside lift 0.15 to grey
 *   with D = baked albedo (texture x vertex tint) x 2 - the mesh's tint rescale the bake drops.
 *   The filtered normal's spread is handled like impShadeSpread: 4 sigma points about the mean,
 *   in and across the sun plane (unscented expectation), so far mips do not go dark.
 * Inputs: nb = filtered world normal (length = spread), albedo = baked albedo x uShade x uTint,
 *   viewDir, leaf = baked leaf fraction, look = the leaf ORM's mean ao/roughness (bake meta), the
 *   shared light uniforms.
 * How to change safely: keep it term-for-term with ptMaterials' leaf; re-measure in flowerlab
 *   (?sp=englishOak&real=1&shadow=0, lod=2 vs lod=imp). */
import * as T from 'three/tsl';
import { CANOPY_V1 } from '../../../config/canopy';
import * as LIGHT from '../../shared/impostorLightTsl';

interface N {
  x: N; y: N; z: N;
  mul(v: unknown): N; div(v: unknown): N; add(v: unknown): N; sub(v: unknown): N; negate(): N; dot(v: unknown): N;
  length(): N; greaterThan(v: unknown): N;
}
type Fx = (...args: unknown[]) => N;
const Q = T as unknown as Record<'float' | 'vec3' | 'max' | 'min' | 'clamp' | 'sqrt' | 'pow' | 'normalize' | 'cross'
  | 'mix' | 'select' | 'cos' | 'sin', Fx>;
const U = LIGHT as unknown as Record<'uKeyDir' | 'uKeyColor' | 'uSkyColor' | 'uGroundColor', N>;
const INV_PI = 1 / Math.PI;
/** TreeGen undersideMix 0.15 (ptMaterials): the back-face lift toward grey sqrt(luma). The full
 *  value measured best (flowerlab 60/90 m: blue 40/32 vs mesh 41/36, contrast 0.90/0.87 vs 0.87/0.85
 *  at half): seen from outside most crown texels are back faces. */
const LIFT = 0.15;

/** The PT leaf mesh's look numbers (bake meta): leaf ORM mean ao (r) and roughness (g). */
export interface PtLeafLook { ao: number; rough: number }
/** The same as shader values: a graph shared by many packs reads them per material. */
export interface PtLeafNodes { ao: N; rough: N }

/** three's BRDF_GGX (Smith-correlated visibility, Schlick F0 0.04) x irradiance - the
 *  MeshStandard sun highlight; the leaf's metalness is 0. */
function ggx(n: N, viewDir: N, nl: N, rough: number | N, key: N): N {
  const r2 = typeof rough === 'number' ? Q.float(Math.max(rough * rough, 0.0025)) : Q.max(rough.mul(rough), 0.0025);
  const a2 = r2.mul(r2), inv = Q.float(1).sub(a2);
  const h = Q.normalize(U.uKeyDir.add(viewDir));
  const nh = Q.max(n.dot(h), 0), vh = Q.max(viewDir.dot(h), 0), nv = Q.max(n.dot(viewDir), 1e-3), l = Q.max(nl, 0);
  const fr = Q.float(0.04).add(Q.float(0.96).mul(Q.pow(Q.float(1).sub(vh), 5)));
  const gv = l.mul(Q.sqrt(nv.mul(nv).mul(inv).add(a2))), gl = nv.mul(Q.sqrt(l.mul(l).mul(inv).add(a2)));
  const vis = Q.float(0.5).div(Q.max(gv.add(gl), 1e-6));
  const dd = Q.float(1).sub(nh.mul(nh).mul(inv));
  const d = a2.mul(INV_PI).div(dd.mul(dd));
  return key.mul(fr.mul(vis).mul(d).mul(l));
}

function shadeOne(n: N, dif: N, thru: N, viewDir: N, leaf: N, look: PtLeafLook | PtLeafNodes, cloudKey: N | null, glint: number): N {
  const L = U.uKeyDir, K = cloudKey ? U.uKeyColor.mul(cloudKey) : U.uKeyColor;
  const nl = n.dot(L);
  const direct = dif.mul(K).mul(Q.max(nl, 0)).mul(INV_PI);
  const hemi = dif.mul(Q.mix(U.uGroundColor, U.uSkyColor, n.y.mul(0.5).add(0.5))).mul(look.ao).mul(INV_PI);
  const fwd = Q.pow(Q.max(viewDir.dot(L.negate()), 0), 8);
  // bark texels (leaf 0) have no transmission: the bark's own fill is the hemi term
  const emis = thru.mul(K).mul(Q.max(nl.negate(), 0).mul(0.35).add(fwd.mul(0.3))).mul(leaf);
  return direct.add(hemi).add(emis).add(ggx(n, viewDir, nl, look.rough, K).mul(glint));
}

export function ptShadeSpread(nb: N, albedo: N, viewDir: N, leaf: N, look: PtLeafLook | PtLeafNodes,
  fillK = 0, shadeMul: N | null = null, cloudKey: N | null = null, meshFill = false): N {
  // x2 = the mesh's tint rescale; back faces lift toward grey sqrt(luma) (LIFT)
  const d2 = albedo.mul(2);
  // meshFill: the mesh lifts back faces ONLY (half the crown) and before its vertex tint (mean 0.5), so the
  // grey is 0.5 sqrt(2 luma) at half weight. The full lift made sunlit far crowns pale (user 12-31).
  const lum = Q.max(d2.dot(Q.vec3(0.2126, 0.7152, 0.0722)), 0);
  const dif = meshFill ? Q.mix(d2, Q.vec3(0.5).mul(Q.sqrt(lum.mul(2))), LIFT * 0.5) : Q.mix(d2, Q.vec3(1).mul(Q.sqrt(lum)), LIFT);
  // meshFill (user 12-31): the mesh lifts only the surface colour toward grey; its transmitted light and
  // its sky floor use the plain leaf colour, and the floor sits under the crown AO (ptMaterials fl).
  const thru = meshFill ? d2 : dif;
  const glint = meshFill ? CANOPY_V1.glint : 1;
  const r = Q.clamp(nb.length(), 1e-4, 1);
  const nh = nb.div(r);
  const al = Q.sqrt(Q.clamp(Q.float(2).mul(Q.float(1).sub(r)), 0, 2));
  const kt = U.uKeyDir.sub(nh.mul(nh.dot(U.uKeyDir)));
  const kl = kt.length();
  const t1 = Q.select(kl.greaterThan(1e-4), kt.div(Q.max(kl, 1e-4)), Q.normalize(Q.cross(nh, Q.vec3(0, 0, 1))));
  const t2 = Q.cross(nh, t1);
  const c = nh.mul(Q.cos(al)), s1 = t1.mul(Q.sin(al)), s2 = t2.mul(Q.sin(al));
  const raw = shadeOne(Q.normalize(c.add(s1)), dif, thru, viewDir, leaf, look, cloudKey, glint)
    .add(shadeOne(Q.normalize(c.sub(s1)), dif, thru, viewDir, leaf, look, cloudKey, glint))
    .add(shadeOne(Q.normalize(c.add(s2)), dif, thru, viewDir, leaf, look, cloudKey, glint))
    .add(shadeOne(Q.normalize(c.sub(s2)), dif, thru, viewDir, leaf, look, cloudKey, glint)).mul(0.25);
  const lit = shadeMul ? raw.mul(shadeMul) : raw;
  if (fillK > 0 && meshFill) {
    const fl = thru.mul(U.uSkyColor).mul(fillK * 1.08).mul(leaf);
    return Q.max(lit, shadeMul ? fl.mul(shadeMul) : fl);
  }
  return fillK > 0 ? Q.max(lit, dif.mul(U.uSkyColor).mul(fillK).mul(leaf)) : lit;
}
