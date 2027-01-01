/* impostorRaster.ts - depth-marched hemi-oct impostor for a pack variant.
 *
 * The atlas is an N×N HEMI-OCTAHEDRAL grid (bakePackAtlas), NOT a strip of azimuth
 * frames. Each cell (gx,gy) is an ortho render from frameDir(gx,gy) with basis
 * frameBasis(f). Map A holds albedo.rgb premultiplied by MSAA coverage + coverage.a; map B holds oct normal.rg
 * + depth.b + coverage.a, where depth is dot(f,p)/R of the FRONT surface. The proxy
 * is a box of half-extent R*1.05 about the plant's bbox centre.
 *
 * Shading is the world's own: lib/lighting.glsl (hemiLambert) and lib/vegLight.glsl
 * (cloud-shadowed key + vegAtmosphere fog), with the shared `U` uniforms bound by
 * name (shared/glslUniforms.ts). That is what makes the mesh -> impostor hand-over
 * invisible: same light, same fog, same output transform.
 *
 * Inputs: a LoadedPack (atlases + meta), a world-space centre, optional height.
 * Outputs: one draw with per-pixel parallax and the hit's true depth.
 * Invariants: the frame pick is the nearest hemi-oct vertex; the march starts at the
 * ray's box entry; the coverage decision happens ONCE per surface crossing, against
 * a per-pixel dither (the reference marchFrame), never at every step; the mip is the
 * pixel's own footprint so a distant crown stays solid instead of speckling.
 * How to change safely: keep encode/decode/depth identical to bakePackAtlas and
 * hemiOct.ts; a change on one side alone silently breaks the match.
 */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import type { LoadedPack } from './packLoader';
import frameSrc from '../../../shaders/lib/hemiOctFrame.glsl?raw';
import lightingSrc from '../../../shaders/lib/lighting.glsl?raw';
import vegLightSrc from '../../../shaders/lib/vegLight.glsl?raw';
import cutoutSrc from '../../../shaders/lib/cutout.glsl?raw';
import { resolveGlsl } from '../../shared/glslIncludes';
import { bindSharedUniforms } from '../../shared/glslUniforms';
import { impostorTslMaterial, bindImpostorSync } from './impostorMaterialTsl';

const VERT = /* glsl */ `
out vec3 vLocal;
uniform vec3 uCamLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const FRAG = /* glsl */ `
precision highp float;
// The live crown carries leaf-level cast shadows and the sRGB->linear blade colour that
// a coverage atlas cannot bake. uShade supplies the missing self-shadow; uTint keeps the
// spectral balance the atlas bake did not carry. Trees calibrate it against the mesh plate;
// patch kinds (grass/forb) bake their own leaf colour, so their tint is identity.
uniform vec3 uTint;
in vec3 vLocal;
out vec4 outColor;
uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
#ifdef IMP_INSTANCED
  // Per-patch camera position and local->world basis (matrix columns), carried as
  // varyings from the instanced vertex shader (one box instance per patch).
  in vec3 vCamLocal;
  in mat4 vPatchMat;
#else
  uniform vec3 uCamLocal;       // camera in proxy-local space
#endif
uniform float uGrid;
uniform float uRadius;
uniform float uExtent;        // bake ortho half-extent = R * 1.05
uniform float uAtlasPx;       // atlas edge in texels (grid * cell)
uniform mat4 uViewProj;       // projection * view, for the hit's gl_FragDepth
#ifndef IMP_INSTANCED
  uniform mat4 uMeshMat;      // pack-local (bake) space -> world: the LIVE plant's own matrix
#endif
uniform float uDissolve;      // dithered cross-fade with the mesh, 0 = invisible
uniform float uCoverage;      // coverage-to-pixel bias: compensates for the single-sample framebuffer
uniform float uShade;         // crown self-shadow the bake does not carry (see createImpostor)
uniform float uLodBias;       // profiling: negative samples sharper atlas texels (leaf texture vs mip averaging)
uniform float uDithMode;      // profiling: 0 = Bayer 4x4, 1 = stable per-pixel hash (breaks the square grid)

${frameSrc}
${resolveGlsl(lightingSrc)}
${resolveGlsl(vegLightSrc)}
${resolveGlsl(cutoutSrc)}

// The bake's octEncode stores n.xz (folded hemisphere); invert it exactly.
vec3 octDecode(vec2 o){
  vec2 p = o * 2.0 - 1.0;
  float y = 1.0 - abs(p.x) - abs(p.y);
  vec3 n = vec3(p.x, y, p.y);
  if (y < 0.0) {
    n.x = (p.x >= 0.0 ? 1.0 : -1.0) * (1.0 - abs(p.y));
    n.z = (p.y >= 0.0 ? 1.0 : -1.0) * (1.0 - abs(p.x));
  }
  return normalize(n);
}

/** Ray/AABB entry and exit for the proxy box (half-extent e), ro inside allowed. */
bool rayBox(vec3 ro, vec3 rd, float e, out float t0, out float t1){
  vec3 inv = 1.0 / rd;
  vec3 a = (-e - ro) * inv, b = (e - ro) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  t0 = max(max(lo.x, lo.y), max(lo.z, 0.0));
  t1 = min(min(hi.x, hi.y), hi.z);
  return t1 > t0;
}

float impHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

/** Frame-space UV of a local point; the same mapping the bake's ortho camera used. */
vec2 frameUV(vec3 p, vec3 r, vec3 u){ return vec2(dot(p, r), dot(p, u)) / (2.0 * uExtent) + 0.5; }

/** SmartImposter atlasUV (impostor.rint:37): clamp inside THIS cell by half a texel of the
 *  sampled mip, or a bilinear/mip fetch at a cell edge mixes in the neighbouring frame.
 *  uAtlasPx = grid * cellPx, so half a mip texel in cell-uv is exp2(lod)*0.5/(uAtlasPx/uGrid). */
vec2 atlasUVLod(vec2 cell, vec2 uv, float lod){
  float pad = exp2(lod) * 0.5 * uGrid / uAtlasPx;
  return (cell + clamp(uv, vec2(pad), vec2(1.0 - pad))) / uGrid;
}

/** 4x4 ordered dither (T18: no TAA on this box, so a STABLE pattern, not per-frame noise).
 *  Used both for the stochastic frame choice and the coverage decision. */
float impBayer(vec2 p){
  const float B[16] = float[16](0.0,8.0,2.0,10.0, 12.0,4.0,14.0,6.0, 3.0,11.0,1.0,9.0, 15.0,7.0,13.0,5.0);
  vec2 q = mod(floor(p), 4.0);
  return (B[int(q.y) * 4 + int(q.x)] + 0.5) / 16.0;
}

/** SmartImposter pickFrame (impostor.rint:147): one of the three hemi-oct triangle frames
 *  around the view, chosen with w^4 sharpening so the nearest view dominates. The reference
 *  relies on TAA to average the stochastic choice; our stable dither averages it in space. */
vec2 pickFrame(vec2 gp, float xi){
  vec2 base = min(floor(gp), vec2(uGrid - 2.0));
  vec2 fr = gp - base;
  vec2 c0, c1, c2;
  vec3 w;
  if (fr.x + fr.y < 1.0) {
    c0 = base; c1 = base + vec2(1.0, 0.0); c2 = base + vec2(0.0, 1.0);
    w = vec3(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    c0 = base + vec2(1.0, 1.0); c1 = base + vec2(1.0, 0.0); c2 = base + vec2(0.0, 1.0);
    w = vec3(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  w *= w; w *= w;
  w /= max(w.x + w.y + w.z, 1e-8);
  return xi < w.x ? c0 : (xi < w.x + w.y ? c1 : c2);
}

void main(){
  // Two independent per-pixel dithers: the dissolve (vs the mesh) and the stochastic
  // coverage decision. A fixed value per pixel keeps the dither stable across frames
  // while a moving camera, so a crown reads as foliage rather than crawling speckle.
  float thrFade = impHash(gl_FragCoord.xy);
  if (thrFade > uDissolve) discard;
  #ifdef IMP_FLAT
    outColor = linearToOutputTexel(vec4(0.1, 0.5, 0.1, 1.0)); // cost probe: no march, no chunks
    return;
  #endif
  float thrCov = uDithMode > 0.5 ? impHash(gl_FragCoord.xy + 17.0) : impBayer(gl_FragCoord.xy + 17.0);

  #ifdef IMP_INSTANCED
    vec3 o = vCamLocal;
  #else
    vec3 o = uCamLocal;
  #endif
  vec3 rd = normalize(vLocal - o);
  // Tree -> camera direction picks one of the three hemi-oct frames around the view.
  vec2 gp = clamp(hemiOctEncode(normalize(o)) * (uGrid - 1.0), vec2(0.0), vec2(uGrid - 1.0));
  vec2 cell = pickFrame(gp, impBayer(gl_FragCoord.xy + 71.0));
  vec3 fr = hemiOctDecode(cell / (uGrid - 1.0));
  vec3 r, u; frameBasis(fr, r, u);

  float t0, t1;
  if (!rayBox(o, rd, uExtent, t0, t1)) discard;

  // One mip for the whole march (the reference marchLod). The derivative of the
  // frame-space UV at the box entry is the pixel's texel footprint, so a distant
  // crown samples its averaged coverage instead of aliasing into leaf gaps.
  vec2 duv = frameUV(o + rd * t0, r, u) * (uAtlasPx / uGrid);
  vec2 dx = dFdx(duv), dy = dFdy(duv);
  float lod = clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-8) + uLodBias, 0.0, 4.0);

  float span = t1 - t0;
  // SmartImposter marchFrame: a 0.12 R shell behind the front surface, with enough steps
  // that one step never jumps over the shell (binary refinement fixes the last 0.8 of it).
  // The old 0.35 shell was a crutch for marching against depth*coverage; now that depth is
  // un-premultiplied the reference's own value reproduces the leaf silhouette.
  float shell = 0.12;
  float depthSpan = abs(dot(rd, fr)) * span / uRadius;
  int steps = clamp(int(ceil(depthSpan / (0.8 * shell))), 6, 40);
  float dt = span / float(steps);
  float prev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; i++) {
    float t = t0 + dt * float(i);
    vec3 p = o + rd * t;
    vec2 uv = frameUV(p, r, u);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { prev = t; inside = false; continue; }
    vec4 nd = textureLod(uNormal, atlasUVLod(cell, uv, lod), lod);
    float sd = dot(fr, p) / uRadius;
    // The bake resolves MSAA against a clear of 0, so rgb AND depth are PREMULTIPLIED by
    // coverage. mip.comp (reference) divides by coverage at every level; without it we
    // marched against depth*coverage (~0.2 of the true depth) and the shell test found the
    // wrong surface, which is what made the crown a hollow, blocky blob.
    float ndZ = nd.b / max(nd.a, 0.02);
    bool solid = nd.a > 0.02 && sd <= ndZ - 0.02 && sd >= ndZ - shell - 0.02;
    if (i == 0 || inside) { inside = solid; prev = t; continue; }
    if (solid) {
      float lo = prev, hi = t;
      for (int k = 0; k < 6; k++) {
        float mid = 0.5 * (lo + hi);
        vec3 pm = o + rd * mid;
        vec4 nm = textureLod(uNormal, atlasUVLod(cell, frameUV(pm, r, u), lod), lod);
        float sm = dot(fr, pm) / uRadius;
        float nmZ = nm.b / max(nm.a, 0.02);
        if (nm.a > 0.02 && sm <= nmZ - 0.02 && sm >= nmZ - shell - 0.02) hi = mid; else lo = mid;
      }
      vec3 ph = o + rd * hi;
      vec2 uh = frameUV(ph, r, u);
      vec2 auv = atlasUVLod(cell, uh, lod);
      vec4 hitN = textureLod(uNormal, auv, lod);
      vec4 hitA = textureLod(uAlbedo, auv, lod);
      // ONE coverage decision per crossing (reference marchFrame). SmartImposter spends a
      // 4x MSAA framebuffer on that decision: each of the four samples independently keeps
      // the leaf, so a 25 %-covered mip survives as 25 % of the SAMPLES and the crown reads
      // solid at a distance. We have one sample per pixel, so the same test erased 70 % of
      // the canopy and left a hollow wire outline. Bias the random threshold down by the
      // inverse of the framebuffer's sample count: a 25 % mip now keeps ~70 % of its pixels,
      // which is what the four MSAA samples would have shown blended together.
      // Instanced patch fields overlap on a world grid: feather coverage toward the box
      // footprint so two adjacent 2.5 m patches cross-fade instead of butting up into a
      // hard rectangle. The tree path has a single plant and keeps the full silhouette.
      float cov = uCoverage;
      #ifdef IMP_INSTANCED
        // vLocal is the box-local position; fade in the last 12 % of the horizontal extent.
        vec2 e = abs(vLocal.xz) / uExtent;
        float edge = 1.0 - smoothstep(0.74, 0.98, max(e.x, e.y));
        cov *= edge;
      #endif
      if (hitA.a > thrCov * cov) {
        // Same premultiplication: oct normal must be divided by coverage before decoding,
        // or the leaf normals collapse toward the centre of the octahedron (mip.comp).
        vec3 n = octDecode(hitN.rg / max(hitN.a, 0.02));
        // The bake stores LINEAR albedo premultiplied by its own MSAA coverage, and the
        // mip averages both together: dividing by the sampled coverage recovers exactly
        // mean(albedo | covered). Squaring a sqrt-albedo bake here instead over-brightens
        // and desaturates a minified crown (measured at 100 m: RGB 84/84/49 vs the mesh's
        // 35/63/16), because (mean(sqrt(A)*C))^2 / mean(C) is not mean(A).
        vec3 albedo = cutoutColour(hitA.rgb, hitA.a);
        #ifdef IMP_INSTANCED
          vec3 world = (vPatchMat * vec4(ph, 1.0)).xyz;
        #else
          vec3 world = (uMeshMat * vec4(ph, 1.0)).xyz;
        #endif
        float viewZ = -(viewMatrix * vec4(world, 1.0)).z;
        // The live leaf's own shade (tree.frag.glsl): 0.6 interior AO, the cloud-shadowed
        // key, and the back-lit translucency that keeps a crown from cutting a black hole.
        // No self-shadow map is baked (the reference spends a visibility atlas plus
        // shadow rays on it): one crown factor stands in for the interior darkening the
        // mesh gets from its own cast shadows, so the mean colour at the hand-over
        // distance matches the mesh it replaces. Calibrated against the A/B plate.
        albedo *= uShade * uTint;
        float ao = 0.6;
        vec3 key = vegKeyLight(world.xz);
        vec3 keyAO = key * mix(1.0, ao, 0.35);
        vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao)
          + albedo * key * 0.35 * max(dot(-n, uKeyDir), 0.0);
        lit = vegAtmosphere(lit, world, viewZ);
        vec4 clip = uViewProj * vec4(world, 1.0);
        gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
        outColor = vec4(lit, 1.0);
        #if defined( TONE_MAPPING )
          outColor.rgb = toneMapping( outColor.rgb );
        #endif
        outColor = linearToOutputTexel( outColor );
        return;
      }
      inside = true; // passed through this foliage layer: only a later re-entry can hit
    }
    prev = t;
  }
  discard;
}`;

export interface Impostor {
  mesh: THREE.Mesh;
  setCamera(cam: THREE.Camera): void;
  dispose(): void;
}

/** Read a numeric URL override for same-session A/B; `null` (no param) keeps the default. */
function queryNum(name: string, fallback: number): number {
  const v = new URLSearchParams(pageSearch()).get(name);
  if (v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Build one depth-marched impostor from a loaded pack and its hemi-oct atlases.
 *
 * `place` is where the LIVE plant stands: either its own local->world matrix (rotation and
 * scale included - the hero carries a scatter yaw, so a bare position is not enough) or the
 * trunk base in world metres. The bake framed every atlas cell around the SOURCE tree's bbox
 * centre, so the proxy is that centre and the mesh matrix is `place * T(bboxCentre)`; the
 * tree's trunk then lands on the live trunk, at the live tree's height and heading.
 * `heightM` scales the baked tree to a live one of another height (the grove reuses one pack). */
/** The bake's frame radius for a pack (the atlas depth unit): its published radius, else the
 *  tree formula the stand bake framed with (buildSotmPack: max(height * 0.6, 4)). */
export function impostorRadius(pack: LoadedPack): number {
  const r = pack.meta.radius;
  return r && r > 0 ? r : Math.max((pack.meta.height ?? 6) * 0.6, 4);
}

export function createImpostor(
  pack: LoadedPack, place: THREE.Vector3 | THREE.Matrix4, heightM?: number
): Impostor {
  // R must stay the BAKE's radius: the atlas stores depth as dot(fr,p)/R, so scaling R
  // here would move every decoded surface. The matrix carries the world scale instead.
  // Grass/forb packs publish their exact bake radius in the meta (a 2.5 m patch is ~1.55 m,
  // far below the tree floor); fall back to the tree formula when absent.
  const metaRadius = pack.meta.radius;
  const R = impostorRadius(pack);
  const b = pack.meta.bounds;
  // For patches the bake framed the body at y = R*0.9 (bakePackAtlas's centre), not at the
  // bbox centre the legacy tree path uses — a patch's bbox is flat, its centre is the root.
  // The presence of an explicit bake radius is the data-driven marker of that patch path.
  const isPatch = !!metaRadius;
  const bc = isPatch
    ? new THREE.Vector3(0, R * 0.9, 0)
    : new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
  const grid = pack.meta.atlas.grid || 8;
  const glslMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
    uniforms: bindSharedUniforms(FRAG, {
      uCamLocal: { value: new THREE.Vector3() },
      uAlbedo: { value: pack.albedo }, uNormal: { value: pack.normal }, uAux: { value: pack.aux ?? null }, uLit: { value: pack.lit ?? null },
      uGrid: { value: grid }, uRadius: { value: R }, uExtent: { value: R * 1.05 },
      uAtlasPx: { value: grid * pack.meta.atlas.px },
      uViewProj: { value: new THREE.Matrix4() },
      uMeshMat: { value: new THREE.Matrix4() },
      uDissolve: { value: 1 },
      // Defaults chosen by the 100 m fidelity A/B (build f9b64f4c → this build):
      //  - impCov 0.7 keeps the dense-crown silhouette (IoU 0.815 here vs 0.78 at 1.0);
      //  - impLod -1 samples one mip sharper, so the atlas keeps LEAF texture instead of
      //    averaging the whole crown into a flat disc (the user's "not like a tree");
      //  - impDith 1 uses a stable per-pixel hash, breaking the 4x4 Bayer square grid
      //    that read as confetti. Each is overridable for a same-session A/B plate.
      uCoverage: { value: queryNum('impCov', 0.7) },
      uLodBias: { value: queryNum('impLod', -1) },
      uDithMode: { value: queryNum('impDith', 1) },
      uShade: { value: 0.29 },
      uTint: { value: new THREE.Vector3(0.66, 1.0, 0.42) }
    }),
    // The LOD bands keep the eye outside the proxy box, so front faces are the only
    // ones a ray can start from; the back half would re-march the same ray.
    side: THREE.FrontSide, transparent: true
  });
  // R6: hand-written TSL on WebGPU behind the hero-only proof flag. WebGL keeps GLSL.
  const q = new URLSearchParams(pageSearch());
  const useTsl = q.get('gpu') === 'webgpu' && q.get('heroLod') === '1';
  const mat = useTsl ? impostorTslMaterial(glslMat) : glslMat;
  const geo = new THREE.BoxGeometry(R * 2.1, R * 2.1, R * 2.1);
  const mesh = new THREE.Mesh(geo, mat);
  if (useTsl) bindImpostorSync(mesh, mat);
  const base = new THREE.Matrix4();
  if (place instanceof THREE.Matrix4) base.copy(place);
  else {
    const s = heightM ? heightM / (pack.meta.height ?? 6) : 1;
    base.makeScale(s, s, s).setPosition(place.x, place.y, place.z);
  }
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(base).multiply(new THREE.Matrix4().makeTranslation(bc.x, bc.y, bc.z));
  // The scene's own updateMatrixWorld recomputes exactly this from `matrix`; copying it
  // once here means the first setCamera (before any render) still has a valid matrix.
  mesh.matrixWorld.copy(mesh.matrix);
  mesh.frustumCulled = false;
  const inverse = new THREE.Matrix4();
  return {
    mesh,
    setCamera(cam: THREE.Camera): void {
      const local = mat.uniforms.uCamLocal!.value as THREE.Vector3;
      local.copy(cam.position).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
      (mat.uniforms.uMeshMat!.value as THREE.Matrix4).copy(mesh.matrixWorld);
      const m = mat.uniforms.uViewProj!.value as THREE.Matrix4;
      m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    },
    dispose(): void { geo.dispose(); mat.dispose(); }
  };
}
