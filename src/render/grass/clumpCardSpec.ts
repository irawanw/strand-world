/* clumpCardSpec.ts - the NUMBERS of the CP2.8 clump card atlas, with no GL in them.
 *
 * Purpose: `clumpCardAtlas.ts` bakes; this file decides what a bake is — the cell
 *   grid and its UV size, where one clump's camera sits and what it frames, what the
 *   patch's population is, what each variant is seeded with, and what the bake's light
 *   overrides are. Split out because every one of those is a decision the planner
 *   reviews from a number, and the unit test must read them without a renderer.
 * Inputs: `REAL_V1.grass.cards` (config/realismGrass.ts) and the blade kind's own
 *   tier-0 ladder (slot count and patch edge), passed in by the bake.
 * Outputs: pure values, plus `ClumpBakeSource` / `ClumpBakeResult`, the shapes the
 *   bake and its host (the grass system) agree on.
 * Invariants:
 *   - `cfg` is ONE CELL in UV (cell size / texture size), which is what a reader
 *     multiplies a cell-local uv by; the brief's 2048^2 target of 512 px cells is a 4x4
 *     grid, and the 4 variants x 2 views fill the bottom two rows (`usedPx`);
 *   - a variant is `core/rng`-seeded by 'clump'+k and nothing else, so the atlas is
 *     the same eight pictures on every boot;
 *   - the bake light is an ALBEDO bake: flat white key, both halves of the hemisphere
 *     at 0.5 grey, and fog / cloud / cascade / canopy / horizon all off. A card that
 *     reads brighter than the blades later means a lit term crept into this list.
 * How to change safely: `clumpCardAtlas.test.ts` pins every number here against the
 *   brief (docs/realism/R2_grass.md CP2.8). Changing the SHAPE of the atlas — cell
 *   size, variants, views — also changes CP2.9a's card shader, in the same commit. */
import * as THREE from 'three';
import { REAL_V1 } from '../../config/realism';
import type { GrassCardsTuning } from '../../config/realismGrass';
import { hashString, rand } from '../../core/rng';

/** Everything the bake's geometry, cameras and uniforms need, flat, so the test can
 * read the numbers without a GL context. */
export interface ClumpAtlasLayout {
  /** clump variants across the atlas (one per column) */
  readonly variants: number;
  /** views per variant, one per row (azimuth 0 and 90 deg) */
  readonly views: number;
  readonly cellPx: number;
  /** the square atlas's edge; cells = atlasPx / cellPx per axis */
  readonly atlasPx: number;
  /** cells across (and up) the whole texture: 4 for 2048 px of 512 px cells */
  readonly gridCells: number;
  /** `U.uClumpAtlasCfg`: ONE cell in UV, what a reader multiplies its cell uv by */
  readonly cfgX: number;
  readonly cfgY: number;
  /** the used band's height in texels - the rows above it are empty */
  readonly usedPx: number;
  /** the square of sward one cell photographs, metres */
  readonly patchWM: number;
  /** the bake frame's height, metres (`clumpHMax`) */
  readonly heightMaxM: number;
  /** pixels a metre spans inside a cell: cellPx / patchWM */
  readonly pxPerMetre: number;
}

export function clumpAtlasLayout(
  cards: GrassCardsTuning = REAL_V1.grass.cards
): ClumpAtlasLayout {
  const gridCells = cards.atlasPx / cards.cellPx;
  return {
    variants: cards.variants,
    views: cards.views,
    cellPx: cards.cellPx,
    atlasPx: cards.atlasPx,
    gridCells,
    cfgX: 1 / gridCells,
    cfgY: 1 / gridCells,
    usedPx: cards.views * cards.cellPx,
    patchWM: cards.patchWM,
    heightMaxM: cards.heightMaxM,
    pxPerMetre: cards.cellPx / cards.patchWM
  };
}

/** Cell (column = variant, row = view), in texels from the atlas's bottom-left; the
 * rows above `usedPx` are never written. */
export function cellOriginPx(variant: number, view: number, cellPx: number): { x: number; y: number } {
  return { x: variant * cellPx, y: view * cellPx };
}

/** The view's azimuth, radians, in the shader's convention (`atan(toCam.x, toCam.z)`,
 * +Z at 0, toward +X): a QUARTER turn between views, so the two cards of a variant are
 * the clump seen from two sides and not its front and back. */
export function viewAzimuthRad(view: number): number {
  return (view * Math.PI) / 2;
}

/** The bake camera's stand-off, metres: far enough that the 1.8 m deep box around the
 * patch is inside the near/far range with room, close enough to stay a small ortho. */
export const BAKE_DIST_M = 2;

/** Slots of the near ladder one cell draws: the tier's slot DENSITY (slots per m^2 of
 * an 8 m patch) kept on the bake's 0.6 m patch, rounded to the bucket step of 16.
 * Density, not the whole ladder — the whole ladder squeezed into 0.36 m^2 would be a
 * wall of 12 288 blades, and the point is the sward the eye already knows. */
export function patchSlots(tierBlades: number, patchM: number, patchWM: number): number {
  const perPatch = (tierBlades * patchWM * patchWM) / (patchM * patchM);
  return Math.max(16, Math.round(perPatch / 16) * 16);
}

/** The variant's seed, exactly as the brief names it: `'clump' + k`. */
export function variantSeed(k: number): string {
  return `clump${k}`;
}

/** The variant's blade hash salt, as the instance's `iIdx`: the grass hash takes
 * (iIdx, aBlade), so one integer pair per variant fixes every blade's height, yaw,
 * width, colour and straw share. Same seed, same clump, every boot. */
export function variantIdx(k: number): [number, number] {
  const s = hashString(variantSeed(k));
  return [1 + Math.floor(rand(s, 7, 11) * 1009), 1 + Math.floor(rand(s, 13, 23) * 1009)];
}

/** One orthographic camera per view: looking horizontally at the patch centre from
 * `BAKE_DIST_M`, framing `patchWM` wide x `heightMaxM` tall with the frame's FLOOR on
 * the ground (y = 0), and a 1.8 m deep box so a lodged blade leaning half a metre out
 * of its patch is inside the picture instead of cut off by the far plane. */
export function bakeCamera(view: number, patchWM: number, heightMaxM: number): THREE.OrthographicCamera {
  const a = viewAzimuthRad(view);
  const cy = heightMaxM / 2;
  const cam = new THREE.OrthographicCamera(
    -patchWM / 2,
    patchWM / 2,
    cy,
    -cy,
    BAKE_DIST_M - 0.9,
    BAKE_DIST_M + 0.9
  );
  cam.position.set(Math.sin(a) * BAKE_DIST_M, cy, Math.cos(a) * BAKE_DIST_M);
  cam.lookAt(0, cy, 0);
  return cam;
}

/** The bake's uniform overrides; the rest of the material's bag rides along, so the
 * cells inherit today's blade shape, strip, tint and meadow palette. Values are plain
 * THREE objects so the test can read them. They are SWAPPED INTO the material's
 * uniform MAP and taken back out — `U` itself is never written. */
export function bakeUniforms(
  cards: GrassCardsTuning = REAL_V1.grass.cards
): Record<string, unknown> {
  return {
    /* the patch sits at the world origin with uCamXZ ON it, so d ~ 0 for every slot:
     * share = 1 and the rank test passes for the whole prefix (CP2.8's full density).
     * The far fades read the same pair, so nothing dissolves at the cell edge. */
    uCamXZ: new THREE.Vector2(0, 0),
    uPatchM: cards.patchWM,
    /* CP2.9a bake arm: randomise each blade's yaw so the 90 deg atlas view is a
     * dense fringe, not an edge-on rake (checker 21:36 open item 1). */
    uBakeYawK: 1,
    uBladeCover: new THREE.Vector3(1e4, 1e4, 1),
    uFarM: 1e4,
    uFadeM: 1,
    /* no clumping: the card IS a clump, and its arrangement is the R2 sequence's. A
     * tussock-flagged blade would otherwise be pulled to a cell centre or dropped by
     * the bare-ground coin. */
    uTussockShare: 0,
    uClumpPull: 0,
    uClumpEmpty: 0,
    /* the ground: one synthetic white texel (clumpCardAtlas's `whiteBakeAtlas`) is the
     * cut height 0 and the grass density 1, so the blades stand on a flat floor and
     * every slot survives the density draw. uGridN 2 keeps the fetch in that texel. */
    uGridN: 2,
    uAtlasScale: new THREE.Vector2(1, 1),
    uDensityScale: 1,
    uFieldDens: new THREE.Vector2(1, 1),
    uCarpetDensFloor: 1,
    uMinY: -1e3,
    uMinNy: -1,
    /* the bake must not inherit the WORLD AT THE ORIGIN (19:42 take: the field's
     * moisture/canopy, the macro swing, the moss stubs and the dry ramp all came through).
     * These are bake-only clones — swapped in as fresh {value} objects and taken back,
     * the live/shared uniforms are never written:
     *   uField: the bake's 1x1 BLACK texel (clumpCardAtlas's `neutralField`) = moisture 0,
     *     canopy 0 -> no moss bias, no moss darkening;
     *   uMacro (0,0,0): strength 0 -> no macro brightness swing on the blade colour;
     *   uMoistHeight (1,1): the shipped off switch for moisture -> height;
     *   uDryRamp (2,3): above any macro/noise value a smoothstep can see -> dryness 0;
     *   uMossHollowDark 1: the moss/hollow albedo multiplier at identity. */
    uMoistHeight: new THREE.Vector2(1, 1),
    uMacro: new THREE.Vector3(0, 0, 0),
    uDryRamp: new THREE.Vector2(2, 3),
    uMossHollowDark: 1,
    /* the cell's own resolution: a 12 mm blade is ~10 px, so the min-pixel-width cut
     * keeps the population exactly as it stands at the reading distance. */
    uPxPerMetre: cards.cellPx / cards.patchWM,
    /* pinned pose: no wind, no time. The atlas is a still of the sward, and CP2.9a's
     * own wind term is the only thing that ever moves a card. */
    uTime: 0,
    uWindSpeed: 0,
    uGust: 0,
    /* the albedo bake's light (the brief's list): a flat key, grey hemi from both
     * halves of the sphere, and every occluder switched off. */
    uKeyColor: new THREE.Color(1, 1, 1),
    uSkyColor: new THREE.Color(0.5, 0.5, 0.5),
    uGroundColor: new THREE.Color(0.5, 0.5, 0.5),
    uFogDensity: 0,
    uFogBank: 0,
    uCloudShadow: 0,
    uCanopyShade: 0,
    // w = 0 on both: no cascade fetch, no skyline term.
    uShadowParams: new THREE.Vector4(0, 0, 0, 0),
    uHorizon: new THREE.Vector4(0, 0, 0, 0),
    uTrailCount: 0
  };
}

/** A half float (the atlas's storage) as a number. `readRenderTargetPixels` hands the
 * texels back in the texture's OWN type, so the per-cell means are decoded here. */
export function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * (frac / 1024) * 2 ** -14;
  if (exp === 0x1f) return frac ? NaN : sign * Infinity;
  return sign * (1 + frac / 1024) * 2 ** (exp - 15);
}

/** What one cell is made of: the mean rgb the blades drew (linear light) and the share
 * of the sampled texels that are blade rather than background. */
export interface ClumpCellMean {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly coverage: number;
}

/** Mean of a 4x4 half-float block (RGBA, 64 values) read back from the atlas.
 * Background texels are in the average on purpose: they are what the card shows. */
export function cellMeanFromBlock(px: Uint16Array): ClumpCellMean {
  const n = Math.max(1, Math.floor(px.length / 4));
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i < px.length; i += 4) {
    r += halfToFloat(px[i]!);
    g += halfToFloat(px[i + 1]!);
    b += halfToFloat(px[i + 2]!);
    a += halfToFloat(px[i + 3]!);
  }
  return { r: r / n, g: g / n, b: b / n, coverage: a / n };
}

/** Height in px of the ONE read-back strip per view row. A 4x4 centre block landed on
 * blade gaps in the 19:42 take; a strip across all four cells of a row means one
 * read-back per view (2 total) instead of eight small stalls. 32 px is the checker's
 * band (20:31): the first blade-band take (8 px at 41) still read coverage 0.00 for
 * one cell - the sward is densest in its lowest 5 cm. */
export const STRIP_H_PX = 32;

/** Where a strip sits inside a cell, px from its floor: the BLADE BAND, not the middle.
 * The 20:35 plate showed the blades fill only the bottom ~15% of the 0.9 m frame (the
 * sward tops out ~0.18-0.2 m), so a mid-cell strip read pure background and the means
 * came out 0. 16 px = 0.019 m up; the strip then spans 0.019-0.075 m (checker 20:31). */
export function stripFloorPx(cellPx: number): number {
  return Math.round(cellPx / 32);
}

/** The per-cell means of one view row, from a single strip read back across the whole
 * atlas width at the cells' BLADE BAND (`stripFloorPx`): `px` is `w` x `h` half-float RGBA (row order is
 * bottom-up — means do not care), split into `cells` columns of `cellPx`. Texels past
 * the last cell clamp into it; the used band never has any. */
export function cellMeansFromStrip(
  px: Uint16Array,
  w: number,
  h: number,
  cellPx: number,
  cells: number
): ClumpCellMean[] {
  const acc = Array.from({ length: cells }, () => ({ r: 0, g: 0, b: 0, a: 0, n: 0 }));
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const c = Math.min(cells - 1, Math.floor(x / cellPx));
      const i = rowOff + x * 4;
      const e = acc[c]!;
      e.r += halfToFloat(px[i]!);
      e.g += halfToFloat(px[i + 1]!);
      e.b += halfToFloat(px[i + 2]!);
      e.a += halfToFloat(px[i + 3]!);
      e.n++;
    }
  }
  return acc.map((e) => ({
    r: e.r / Math.max(1, e.n),
    g: e.g / Math.max(1, e.n),
    b: e.b / Math.max(1, e.n),
    coverage: e.a / Math.max(1, e.n)
  }));
}

/* ------------------------------------------------- the TIP band (FIX.1c aerial albedo) */

/** Height in px of the ONE TIP-strip read-back per view row (docs/realism/R2_FIX.md
 * FIX.1c). 24 px = 0.084 m of the 0.9 m frame: the top third of the sward's own
 * silhouette (see `tipFloorPx`), read at a cost that keeps the boot bake inside
 * `bakeBudgetMs` - the strip read, not the draw, is what the bake spends. */
export const TIP_STRIP_H_PX = 24;

/** Where the TIP strip sits inside a cell, px from its floor. The brief said "the top
 * third of each card", but the CARD is a 0.9 m frame and the sward inside it tops out
 * at ~0.2 m (`stripFloorPx`'s own measurement, and `?dbg=clumpatlas=1` prints the
 * covered row span): the literal top third of a cell is empty background at alpha 0,
 * so the LIT TIP ROWS are the top third of the covered band - 0.14-0.22 m up here,
 * i.e. above the blade band the atlas mean reads (0.019-0.075 m). Same atlas, same
 * read-back path, no new texture, no per-pixel term. */
export function tipFloorPx(cellPx: number): number {
  return Math.round(cellPx * 0.156); // 40 px of 256 = 0.14 m of the 0.9 m frame
}

/** The ALPHA-WEIGHTED mean of one tip strip, over every cell of the row at once (one
 * number for the whole atlas, which is all the aerial pull needs): each texel counts
 * by its own coverage, so the background texels of the sparse upper sward (alpha 0)
 * add nothing and the value is the colour of the lit tips, not of the frame around
 * them. `coverage` is the mean alpha of the band - the confidence of the number, and
 * what `readTipMeans` falls back on when a GPU or a sparse sward leaves it empty. */
export function tipMeanFromStrip(px: Uint16Array): {
  r: number;
  g: number;
  b: number;
  coverage: number;
} {
  let r = 0;
  let g = 0;
  let b = 0;
  let wsum = 0;
  let aSum = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = halfToFloat(px[i + 3]!);
    aSum += a;
    if (a <= 0) continue;
    r += a * halfToFloat(px[i]!);
    g += a * halfToFloat(px[i + 1]!);
    b += a * halfToFloat(px[i + 2]!);
    wsum += a;
  }
  const n = Math.max(1, px.length / 4);
  if (wsum <= 0) return { r: 0, g: 0, b: 0, coverage: 0 };
  return { r: r / wsum, g: g / wsum, b: b / wsum, coverage: aSum / n };
}

/** One clump's worth of bake input, taken from the live grass system. */
export interface ClumpBakeSource {
  /** the live blade material: grass kind, tier 0's own compiled program */
  readonly mat: THREE.ShaderMaterial;
  /** tier 0's slot ladder: the vertex + index stream the near sward draws from */
  readonly geo: THREE.BufferGeometry;
  /** the ladder's slot count, so the cell's prefix is a density-preserving share */
  readonly blades: number;
  /** the patch edge the ladder was built for (GRASS_V1.patchM) */
  readonly patchM: number;
}

/** What a finished bake leaves behind. */
export interface ClumpBakeResult {
  readonly texture: THREE.Texture;
  /** the target the texture belongs to: the lab plate reads its texels back from here */
  readonly rt: THREE.WebGLRenderTarget;
  readonly cfg: THREE.Vector2;
  /** one entry per cell, variant-major then view */
  readonly means: readonly ClumpCellMean[];
  readonly ms: number;
  /** The program compile/link the FIRST bake would otherwise eat (the bake is the
   * live material's first draw — checker 20:46), warmed before `ms` is timed. */
  readonly compileMs: number;
  /** The two 2048x32 read-backs timed apart from the draw loop (checker 21:00:
   * fill vs readback, before any cellPx change). `ms` includes this. */
  readonly readMs: number;
  /** The last empty render + the mip chain it asks for, timed apart (checker 20:31:
   * price the chain before touching cellPx). */
  readonly mipMs: number;
  readonly cells: number;
  readonly slots: number;
}

/** The atlas target: half-float so a blade's linear albedo keeps its bits, mips built
 * at the END of the bake (three builds the chain when it unbinds a target that asks,
 * the impostorBake pattern) so a card seen at 40 m does not shimmer. */
export function bakeTarget(lay: ClumpAtlasLayout): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(lay.atlasPx, lay.atlasPx, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: true
  });
  rt.texture.name = 'clumpAtlas';
  rt.texture.colorSpace = THREE.NoColorSpace; // albedo + coverage, never an sRGB decode
  rt.texture.generateMipmaps = false; // turned on only for the last, empty render
  return rt;
}
