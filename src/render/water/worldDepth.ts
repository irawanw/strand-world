/* worldDepth.ts - the whole-world depth map behind `cascadeDamp`.
 * Purpose: `shaders/lib/sea.glsl`'s `depthSample` reads a fine 2 km window that follows
 * the camera and, past it, THIS map - one coarse depth per texel over the entire world.
 * Without it the far sea is assumed `DEEP_M` everywhere, so a coast 1-3 km out gets full
 * swell energy on top of what the shore map damps, and it shows as a white fringe of
 * over-steep waves along the distant shoreline.
 * The map is static: the height field does not move, so one bake at boot answers for the
 * whole session.
 * Inputs: the world seed, the elevation window, the edge length (the quadtree
 * root, `LOD_V1.worldSizeM`), the texel edge, and `WATER_V1.seaLevelM` every frame.
 * Outputs: two uniforms (`uWorldDepthTex` R16F, `uWorldDepthExtent`), `hasWaterNear`
 * (the gate on the sea's own draw and on its two offscreen scene passes) plus
 * telemetry.
 * Invariants: exactly one bake in flight; the extent uniform is published with the bytes
 * it belongs to; the texture starts as one texel of `DEEP_M`, which is what the shader
 * assumed before this map existed - so a bake that never lands reproduces the open-ocean
 * assumption exactly rather than flattening the far sea. The lattice is the CORNER
 * convention (`uv = xz / extent + 0.5`, texels at the edges of the world square), the
 * same one `world/depth/depthField.ts` bakes and `sea.glsl` samples.
 * `hasWaterNear` answers TRUE until the first bake lands and whenever the scan window
 * leaves the world square: the same safe error as the placeholder texel above (draw the
 * sea rather than erase it), and the alternative would hide the coast for the first
 * frames of a session. After that it is exact to one lattice cell and cached per cell,
 * so the scan (a few thousand half-decodes at 1.5 km) happens once per cell crossed.
 * How to change safely: 512 texels over 16 km is a 32 m cell, far finer than the 600 m
 * swell this only has to damp; making it finer costs one height evaluation per texel on
 * a worker at boot, and the sea's look does not need it. If the world ever grows past
 * `LOD_V1.worldSizeM`, this map and `depthSample`'s uv must change together. */
import * as THREE from 'three';
import { floatToHalf, halfToFloat } from '../../core/half';
import { isCancelled } from '../../workers/pool';
import { bakeDepth, createDepthPool } from '../../workers/depthPool';
import type { DemSource } from '../../world/dem/demMap';
import { anyWaterNear, DEEP_M } from '../../world/depth/depthField';
import { configureBakedTile } from '../shared/dataTexture';
import { U } from '../shared/uniforms';

/** Sea-level move (m) that invalidates the baked world map (the GUI slider). */
const SEA_REBAKE_M = 0.5;

export interface WorldDepthUniforms {
  uWorldDepthTex: { value: THREE.Texture };
  uWorldDepthExtent: { value: number };
}

export interface WorldDepth {
  uniforms: WorldDepthUniforms;
  /** Kick the one bake (and re-kick it if the sea line moved). */
  update(seaLevelM: number): void;
  /** True when the sea can be on screen at all from (x, z): some texel within `rangeM`
   * holds water, OR the camera is within `edgeKeepM` of the world square - past that
   * border there is no terrain either and the sea plane IS the horizon. Answers true
   * until the world map has baked (the open-ocean assumption) and when the scan window
   * runs past the square, which the map cannot answer. Cached per lattice cell,
   * so the scan costs nothing in the steady state. The mesh passes `edgeKeepM` (the fog
   * range); the two offscreen passes pass 0, because a horizon 2 km out is not worth two
   * scene renders. */
  hasWaterNear(x: number, z: number, rangeM: number, edgeKeepM?: number): boolean;
  info(): { bakes: number; lastMs: number; pending: boolean };
  dispose(): void;
}

class WorldDepthSystem implements WorldDepth {
  readonly uniforms: WorldDepthUniforms;

  private readonly pool: ReturnType<typeof createDepthPool>;
  private disposed = false;
  private pending = false;
  private bakes = 0;
  private lastMs = 0;
  private seaLevelM = 0;
  private texelLoaded = 0;
  private loadedExtentM: number;
  /* The "can the sea be on screen at all" answer, cached per lattice cell the camera
   * crosses. The sea's two offscreen passes are FULL scene renders and the sea mesh is
   * a ~180 k-triangle plane with the heaviest fragment shader in the project - and both
   * ran at every INLAND pose, because the old gate only asked whether a frustum ray
   * meets the infinite plane y = seaLevel within 4 km, which it always does when the
   * camera looks downhill. Water exists only where this map is positive, so one scan of
   * a 32 m lattice answers for the camera.
   * One entry per (rangeM, edgeKeepM) pair: the mesh and the passes ask with different
   * numbers every frame, and a single slot would miss on every other call. */
  private readonly waterCache = new Map<string, { cx: number; cz: number; answer: boolean }>();
  // Frame 1: one texel of the open-ocean depth - exactly what the shader assumed before
  // this map existed. The real map replaces the texture object outright, because a
  // DataTexture's size comes from `image`, so refilling `data` alone could not resize it.
  private texture: THREE.DataTexture;

  constructor(
    private readonly seed: number,
    dem: DemSource | null,
    private readonly extentM: number,
    private readonly texelN: number
  ) {
    this.pool = createDepthPool(dem);
    this.loadedExtentM = extentM;
    this.texture = WorldDepthSystem.newTexture(new Uint16Array([floatToHalf(DEEP_M)]), 1);
    U.uWorldDepthTex.value = this.texture;
    U.uWorldDepthExtent.value = extentM;
    this.uniforms = {
      uWorldDepthTex: U.uWorldDepthTex,
      uWorldDepthExtent: U.uWorldDepthExtent
    };
  }

  /** One R16F depth texture: one channel, metres of water, no mip chain. */
  private static newTexture(data: Uint16Array, n: number): THREE.DataTexture {
    const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
    return configureBakedTile(t);
  }

  /** The lattice walk is the unit-tested pure `anyWaterNear`; this only decodes the
   * halfs the texture holds. */
  private scanWater(x: number, z: number, rangeM: number, edgeKeepM: number): boolean {
    const data = this.texture.image.data as Uint16Array | undefined;
    if (!data || data.length < this.texelLoaded * this.texelLoaded) return true;
    return anyWaterNear({
      x,
      z,
      rangeM,
      extentM: this.loadedExtentM,
      n: this.texelLoaded,
      depthAt: (t) => halfToFloat(data[t]!),
      edgeKeepM
    });
  }

  update(sea: number): void {
    if (this.disposed || this.pending) return;
    const stale = this.texelLoaded === 0 || Math.abs(sea - this.seaLevelM) > SEA_REBAKE_M;
    if (!stale) return;
    this.seaLevelM = sea;
    this.pending = true;
    bakeDepth(this.pool, {
      seed: this.seed,
      seaLevelM: sea,
      centreX: 0,
      centreZ: 0,
      extentM: this.extentM,
      n: this.texelN
    }).then(
      (bake) => {
        this.pending = false;
        if (this.disposed) return;
        this.lastMs = bake.ms;
        const packed = new Uint16Array(bake.data.length);
        for (let k = 0; k < bake.data.length; k++) packed[k] = floatToHalf(bake.data[k]!);
        const next = WorldDepthSystem.newTexture(packed, bake.n);
        this.texture.dispose();
        this.texture = next;
        U.uWorldDepthTex.value = next;
        U.uWorldDepthExtent.value = bake.extentM;
        this.loadedExtentM = bake.extentM;
        this.texelLoaded = bake.n;
        // A new bake means a new lattice (the sea line moved): drop the answers.
        this.waterCache.clear();
        this.bakes++;
      },
      (err: unknown) => {
        this.pending = false;
        if (!isCancelled(err)) throw err;
      }
    );
  }

  hasWaterNear(x: number, z: number, rangeM: number, edgeKeepM = 0): boolean {
    if (this.texelLoaded === 0) return true; // the open-ocean assumption: deep everywhere
    const cell = this.loadedExtentM / (this.texelLoaded - 1);
    const cx = Math.round(x / cell);
    const cz = Math.round(z / cell);
    const key = `${rangeM}|${edgeKeepM}`;
    const hit = this.waterCache.get(key);
    if (hit && hit.cx === cx && hit.cz === cz) return hit.answer;
    const answer = this.scanWater(x, z, rangeM, edgeKeepM);
    this.waterCache.set(key, { cx, cz, answer });
    return answer;
  }

  info(): { bakes: number; lastMs: number; pending: boolean } {
    return { bakes: this.bakes, lastMs: this.lastMs, pending: this.pending };
  }

  dispose(): void {
    this.disposed = true;
    this.pool.dispose();
    this.texture.dispose();
  }
}

export function createWorldDepth(
  seed: number,
  dem: DemSource | null,
  extentM: number,
  texelN: number
): WorldDepth {
  return new WorldDepthSystem(seed, dem, extentM, texelN);
}
