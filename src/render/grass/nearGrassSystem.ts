/* nearGrassSystem.ts - the WRAPPED NEAR LATTICE: one instanced draw of
 * `nearWindow.slots` blade slots over a square window of `nearWindow.windowM`
 * metres that follows the camera, filling the reading distance the patch ring
 * still leaves bare inside ~4.5 m.
 * Purpose: the patch ring thins the near field (its rank/share curve and the
 * 8 m patch budget both work against reading distance). This lattice is the
 * opposite trade: FIXED slot count, FIXED cost, no streaming - each slot owns
 * a fixed world coordinate on a periodic lattice (period = windowM, anchored
 * at the world origin) and the vertex shader draws the copy that lies inside
 * the camera's window (nearWrap.ts is the CPU twin of the wrap). Blades are
 * planted: between wraps a slot never moves; a wrap teleports it across the
 * window at distance >= windowM/2, where the vKeep dissolve (ends at
 * near.farM = 4.5 m < 4.8 m) guarantees it is invisible.
 * Ground data: the NearTile (nearTile.ts) bakes the height/normal/density
 * field around the camera and swaps it in behind the loader; while the first
 * bake runs the mesh stays hidden, so the field FADES IN with the walk-in
 * instead of popping. The lattice geometry (nearLatticeGeo.ts) never changes.
 * Inputs: scene/camera/renderer (drawing-buffer size for uPxPerMetre),
 *   params.grassNear (telemetry), config (seed, `?near`), the elevation window.
 * Outputs: one scene group with one instanced mesh; the tile texture.
 * Invariants:
 * - farM <= windowM / 2 (nearWrap.test.ts pins the invisibility-at-wrap);
 * - the window always lies inside the tile by a 7.2 m margin at bake time, so
 *   the tile clamp (edge texel centres) only ever bites while a rebake is
 *   late - at a SPRINT the far edge (vKeep ~ 0) may sample a stale height for
 *   a few tenths of a second; walking (5.2 m / 1.5 m/s = 3.5 s per rebake,
 *   bake ~ 0.3 s) never reaches it;
 * - instanceCount is constant: quality/density thin IN PLACE (uDensityScale
 *   x the tile's density), never by dropping lattice rows.
 * How to change safely: the wrap formula and the tile layout are shared with
 * shaders/grass.vert.glsl (`#ifdef NEAR`) - change both, then run
 * nearWrap.test.ts and one hill_near shot. */
import * as THREE from 'three';
import { GRASS_V1 } from '../../config/grass';
import { toneFor } from '../../config/grass/tone';
import { bladeLookFor, creaseArm } from '../../config/grass/bladeDetail';
import { labBladeArms } from '../../config/grass/bladeArms';
import { WATER_V1 } from '../../config/water';
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import type { HeightField } from '../../world/height/height';
import type { DemSource } from '../../world/dem/demMap';
import type { Config } from '../../core/config';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import { createNearMaterial } from './grassMaterial';
import { habitatGrass } from '../../config/habitatLab';
import { winMinFor } from './nearWrap';
import { pocExcludesArmed, understoryRestored } from '../../config/worldPoc';
import { createNearLatticeGeo } from './nearLatticeGeo';
import { ROWS_TURF, rowsNearReal } from './grassLayout';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';
import { NearTile } from './nearTile';

export interface NearGrassInfo {
  /** Texel rows baked this second. */
  rowsPerS: number;
  /** Rebakes this second. */
  rebakesPerS: number;
  /** Last bake's wall time, ms. */
  bakeMs: number;
}

export class NearGrassSystem implements System {
  readonly name = 'grassNear';
  private readonly win = GRASS_V1.nearWindow;
  private readonly group = new THREE.Group();
  // tuft fans: built in the ctor - createNearMaterial needs config.gTuft, and
  // parameter properties are not assigned while field initializers run.
  private readonly mat: THREE.ShaderMaterial;
  // grassSystem's convention: three's IUniform.value is `any`, so each field
  // is written straight off the uniforms bag.
  private readonly uni: Record<string, THREE.IUniform>;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mesh: THREE.Mesh;
  private readonly height: HeightField;
  private readonly fields: MaterialFields;
  private readonly tile: NearTile;
  private readonly infoState: NearGrassInfo = { rowsPerS: 0, rebakesPerS: 0, bakeMs: 0 };
  private secAccum = 0;
  private first = true;

  constructor(
    scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly params: Params,
    private readonly config: Config,
    dem: DemSource | null,
    /** WebGPU: the generated NEAR material and its bag (no GLSL uniforms). */
    wg?: { mat: THREE.ShaderMaterial; uni: Record<string, THREE.IUniform> }
  ) {
    this.group.name = 'grassNear';
    hideFromSeaPass(this.group);

    // `?gNear=1`: the near lattice IS the <8 m band - it takes the boost too
    const nearV = this.config.gNear > 0 ? GRASS_V1.nearBoost : null;
    const toneK = this.config.gTone > 0 ? toneFor(this.config.gTone).bladePullK : null;
    const arms = labBladeArms(); // R1a: zeros outside the lab, so the live blades do not change
    this.mat = wg?.mat ?? createNearMaterial({
      tuftK: this.config.gTuft, lodOn: this.config.gLod > 0, shadeOn: this.config.gShade > 0,
      nearBoostV: nearV, tonePullK: toneK, creaseK: creaseArm(Math.max(this.config.gCrease, arms.crease)),
      look: bladeLookFor({ spread: Math.max(this.config.gSpread, arms.spread), back: Math.max(this.config.gBack, arms.back), vein: Math.max(this.config.gVein, arms.vein), kink: Math.max(this.config.gKink, arms.kink), hair: Math.max(this.config.gHair, arms.hair) })
    });
    this.uni = wg?.uni ?? this.mat.uniforms;
    /* CP2.2b R2: the near lattice is the only blade the eye stands inside, so it
     * is where the arch reads as a polyline - the real arm gives it the brief's
     * two extra rows (4 -> 6) on the tip-heavy spacing. Unarmed it is ROWS_TURF,
     * the shipped ladder. */
    this.geo = createNearLatticeGeo(
      this.win,
      this.config.gTuft,
      realGroupArmed('SHAPE')
        ? rowsNearReal(
            REAL_V1.grass.shape.rowTipExp,
            REAL_V1.grass.shape.rowNearExtra,
            REAL_V1.grass.shape.rowMinRows
          )
        : ROWS_TURF
    );
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.name = 'grassNear_lattice';
    // The window always contains the camera; the base geometry's bounds (one
    // unit blade at the origin) would cull the draw everywhere else.
    this.mesh.frustumCulled = false;
    // Hidden until the FIRST tile bake lands (fade in with the walk-in).
    this.mesh.visible = false;
    this.group.add(this.mesh);

    this.height = createHeightField(config.seed, dem?.map ?? null);
    this.fields = new MaterialFields(config.seed, this.height);
    this.tile = new NearTile(this.win, habitatGrass().near, this.height, this.fields, this.uni);
    // A context restore re-creates textures with undefined contents: force a
    // full re-bake of the tile the shader reads.
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onRestore);
  }

  private readonly onRestore = (): void => {
    if (Number.isFinite(this.tile.centreX)) this.tile.start(this.tile.centreX, this.tile.centreZ);
  };

  update(dt: number): void {
    if (!this.win.enabled || !this.config.near) {
      this.group.visible = false;
      // Report the gate itself: a 0-triangle grassNear ledger row must read
      // "disabled by config", not "the bake failed".
      this.params.grassNear.enabled = false;
      this.params.grassNear.visible = false;
      return;
    }
    this.group.visible = true;
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    /* AGL gate: the lattice fills the reading distance an eye at 1.7 m has
     * under 4.5 m. A flying or airborne camera would draw 960 k sub-pixel
     * triangles for nothing (bench: +0.8 ms main at the flight pose), and
     * the ground texture alone is correct up there. */
    // WORLD-POC: the near lattice is an old-grass copy inside the proof square; hide it while the
    // walker stands there (P2 replaces it). Outside the square the shipped lattice is untouched.
    this.mesh.visible =
      (!pocExcludesArmed(camX, camZ) || understoryRestored('grass')) &&
      this.tile.ready && this.camera.position.y - this.height.heightAt(camX, camZ) < this.win.maxAglM;
    this.frameUniforms(camX, camZ);

    /* Rebake rule: the window sits inside the tile by
     * tileM/2 - windowM/2 = 7.2 m; trigger at 5.2 m so the bake (~0.3 s of
     * budgeted rows) lands while the OLD tile still covers the window. */
    if (this.first) {
      this.first = false;
      this.tile.start(camX, camZ);
    } else if (!this.tile.baking) {
      const dx = camX - this.tile.centreX;
      const dz = camZ - this.tile.centreZ;
      if (dx * dx + dz * dz > 5.2 * 5.2) this.tile.start(camX, camZ);
    }
    if (this.tile.baking) this.tile.step(this.win.bakeBudgetMs);
    this.telemetry(dt, camX, camZ);
  }

  /** Per-frame uniforms (same rule as the patch ring: distance-driven). */
  private frameUniforms(camX: number, camZ: number): void {
    this.uni.uCamXZ!.value.set(camX, camZ);
    const w = this.win.windowM;
    this.uni.uWinMin!.value.set(winMinFor(camX, w), winMinFor(camZ, w));
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.uni.uPxPerMetre!.value = Math.max(
      1e-3,
      (size.y * this.camera.projectionMatrix.elements[5]!) / 2
    );
    // `?gDens` (PT.10a) scales the keep chain on both grass systems alike.
    this.uni.uDensityScale!.value = GRASS_V1.densityScale * this.config.gDens;
    this.uni.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
  }

  /** Telemetry for __STRAND.info().grassNear: a missing draw traces here -
   * `visible: false` after boot means the first bake never landed. */
  private telemetry(dt: number, camX: number, camZ: number): void {
    const gn = this.params.grassNear;
    gn.enabled = true;
    gn.visible = this.mesh.visible;
    gn.baking = this.tile.baking;
    gn.bakeMs = this.tile.bakeMs;
    gn.camDistM = Number.isFinite(this.tile.centreX)
      ? Math.hypot(camX - this.tile.centreX, camZ - this.tile.centreZ)
      : -1;

    this.secAccum += dt;
    if (this.secAccum < 1) return;
    this.secAccum -= 1;
    const { rows, rebakes } = this.tile.drainCounters();
    this.infoState.rowsPerS = rows;
    this.infoState.rebakesPerS = rebakes;
    gn.rowsPerS = rows;
    gn.rebakesPerS = rebakes;
  }

  benchHide(hide: boolean): void {
    this.group.visible = !hide;
  }

  dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onRestore);
    this.group.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
    this.tile.dispose();
  }

  /** Telemetry for the debug panel / shots report (the B2 gate reads it). */
  info(): NearGrassInfo {
    return this.infoState;
  }
}

/** One-line factory for app/systems.ts. */
export function createNearGrassSystem(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  params: Params,
  config: Config,
  dem: DemSource | null,
  wg?: { mat: THREE.ShaderMaterial; uni: Record<string, THREE.IUniform> }
): NearGrassSystem {
  return new NearGrassSystem(scene, camera, renderer, params, config, dem, wg);
}
