/* forbSystem.ts - the dandelion draw: ONE instanced mesh over a STREAMING
 * CELL WINDOW around the camera.
 * Purpose: put forbs (dandelions, daisies, yarrow) in the meadow - flat
 * toothed rosettes + stems with pom heads, in clumps, never on forest, never
 * on steep ground. The RULE lives in world/scatter/forbs.ts (pure and
 * unit-tested); this class only streams and draws what it answers.
 * Why a window: a clump field is sparse (~1.5 k plants), so a camera-
 * following streaming window (the near-lattice no-pop idea at flower scale,
 * streamed like scatter) beats both a fixed lattice and a world-wide buffer.
 * Data flow per cell (2 m square): bakeForbCell -> plants + seat plane.
 * Cells live in a Map, baked under a floor+ms budget (the scatter rule: a
 * pure time budget buys nothing when starved) and evicted past
 * `window.evictM`. Per frame `rebuild` refills the instance buffer from the
 * cells inside the DRAW radius (farM + 1.5 m). The dissolve (vKeep, shader)
 * ends at farM < evictM, so a plant is invisible before its cell can be
 * streamed out: the no-pop rule.
 * Inputs: scene/camera, params.forb, config (seed, `?dan`, `?dandbg`), the DEM window.
 * Outputs: one group with one instanced mesh; params.forb telemetry;
 *   U.uForbMask / U.uForbMaskWin (the short-sward mask, see forbMask.ts).
 * Invariants:
 * - fade.farM + 1.5 < evictM - cellM: streamed out only while invisible;
 * - instance count capped at maxInstances (the tris gate: cap x
 *   trisPerPlant <= 300 k); over the cap the FARTHEST plants drop;
 * - the per-frame bake order is deterministic (ring offsets sorted by
 *   Chebyshev distance, then (dx, dz)): two runs of the same walk bake the
 *   same cells in the same order (AGENTS.md determinism);
 * - no flower draw from a flying camera (AGL dissolve, see `aglFade`).
 * How to change safely: template geometry lives in forbTemplate.ts, the mask
 * in forbMask.ts, the cell bake in forbCells.ts; this file is streaming,
 * uniforms and telemetry only. */
import { applyCapFade } from './forbCapFade';
import * as THREE from 'three';
import { FORBS_V1 } from '../../config/forbs';
import { flowerLabCell, flowerLabPlants } from '../../config/flowerLab';
import { habitatOf } from '../../config/habitat/regions';
import { WATER_V1 } from '../../config/water';
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import type { HeightField } from '../../world/height/height';
import type { DemSource } from '../../world/dem/demMap';
import type { Config } from '../../core/config';
import { smoothstep } from '../../core/math';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import { createForbMaterial } from './forbMaterial';
import { createForbMaterialTsl, packForbTemplate, syncForbTsl } from './forbMaterialTsl';
import { U } from '../shared/uniforms';
import { ForbMask } from './forbMask';
import { bakeForbCell, cellKey, flowerCompositionForBake, type Cell } from './forbCells';
import { dumpForbCells, writeForbTelemetry } from './forbDump';
import { FLOWER_COMPOSITION_V1, type FlowerComposition } from '../../config/flowerComposition';
import { createForbTemplate, touchForbInstances, type ForbTemplate } from './forbTemplate';
import { realKilled } from '../shared/realDefines'; // RL2.11c `?rk=FORB` (realDefines.ts)

import type { ForbInfo } from './forbDump';

const WARM_DRAWS = 8;
/** Flowers are not drawn from above win.maxAglM; they start growing this far over it, so a landing finds them, m. */
const GROW_ABOVE_M = 60;

export class ForbSystem implements System {
  readonly name = 'forb';
  private readonly cfg = FORBS_V1;
  private readonly win = FORBS_V1.window;
  /** the meadow composition with the ?flDensity/?flHead/?flDrift arms applied
   * (config/flowerComposition.ts): it decides WHICH species a cell hosts and
   * how big its head is. */
  private readonly comp: FlowerComposition;
  readonly group = new THREE.Group(); // public: render/veg/vegShadowCast.ts registers it as a caster
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly template: ForbTemplate;
  private readonly mask = new ForbMask();
  private readonly height: HeightField;
  private readonly fields: MaterialFields;
  private readonly cells = new Map<number, Cell>();
  /** bake ring half-range, cells */
  private readonly half: number;
  /** deterministic bake order: offsets sorted by Chebyshev distance, then dx, dz */
  private readonly offsets: { dx: number; dz: number }[] = [];
  private readonly picked: Cell[] = [];
  private drawn = 0;
  /** Distance (m) of the first cell the instance cap cut, Infinity when nothing was cut. */
  private capD = Infinity;
  /** WebGPU: main-camera draws so far. Until WARM_DRAWS the field draws one zero-size plant when it
   * holds none: its shader is built at the first draw, a 0.6 s freeze when met on a walk (12-31). */
  private draws = 0;
  /** The far-fade end actually used: cfg.fade.farM, pulled in when the cap binds. */
  private farEff: number = FORBS_V1.fade.farM;
  private readonly spHist: [number, number, number] = [0, 0, 0];
  /** the DRAWN plant of each species closest to the camera - the review cams
   * need a named plant to point at (a species can be drawn yet grazed out of
   * view). */
  private readonly spNearest: { x: number; y: number; z: number; d2: number }[] = [0, 1, 2].map(
    () => ({ x: 0, y: 0, z: 0, d2: Infinity })
  );
  private readonly infoState: ForbInfo = {
    cellsPerS: 0,
    plants: 0,
    cells: 0,
    species: this.spHist,
    nearest: this.spNearest
  };
  private cellsThisSec = 0;
  private secAccum = 0;
  private lastCamX = Number.NaN;
  private lastCamZ = Number.NaN;

  constructor(
    scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly params: Params,
    private readonly config: Config,
    private readonly dem: DemSource | null,
    private readonly backend: 'webgl' | 'webgpu' = 'webgl'
  ) {
    // W4a: the CPU streaming is backend-agnostic; only the material differs.
    if (backend === 'webgpu') {
      const tsl = createForbMaterialTsl();
      this.mat = tsl.material;
    } else this.mat = createForbMaterial();
    this.height = createHeightField(config.seed, dem?.map ?? null);
    this.fields = new MaterialFields(config.seed, this.height);
    this.comp = flowerCompositionForBake(FLOWER_COMPOSITION_V1, config);
    this.half = Math.ceil(this.win.evictM / this.win.cellM);
    for (let dz = -this.half; dz <= this.half; dz++) {
      for (let dx = -this.half; dx <= this.half; dx++) this.offsets.push({ dx, dz });
    }
    this.offsets.sort(
      (a, b) =>
        Math.max(Math.abs(a.dx), Math.abs(a.dz)) - Math.max(Math.abs(b.dx), Math.abs(b.dz)) ||
        a.dx - b.dx ||
        a.dz - b.dz
    );
    this.group.name = 'forb';
    scene.add(this.group);
    hideFromSeaPass(this.group);
    this.template = createForbTemplate(this.cfg.geometry, this.win.maxInstances);
    if (backend === 'webgpu') packForbTemplate(this.template.bgeo);
    this.mesh = new THREE.Mesh(this.template.bgeo, this.mat);
    this.mesh.name = 'forb_field';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.group.add(this.mesh);
    if (backend === 'webgpu') this.mesh.onAfterRender = () => { this.draws++; };
    this.mat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    U.uForbMask.value = this.mask.texture;
  }

  /** The material's uniform bag, shared BY REFERENCE with the near-head mesh
   * (nearHeadMaterial.ts): one clock, one sun, one set of head colours. */
  get uniforms(): THREE.ShaderMaterial['uniforms'] {
    return this.mat.uniforms;
  }

  /** The field's AGL dissolve (1 = a walking camera among the flowers); the
   * near-head mesh fades on the same value, so a hidden field never leaves a
   * mesh head behind. */
  get flowerFade(): number {
    return this.mat.uniforms.uAglFade!.value as number;
  }

  /** Read-only view of the live instance buffers, for the near-head filter
   * (nearHeadSystem.ts). Never write these arrays from outside: fillInstances
   * owns the refill and the shader's identity rule depends on it. */
  get instances(): {
    xz: Float32Array; base: Float32Array; size: Float32Array;
    nrm: Float32Array; seed: Float32Array; drawn: number;
  } {
    const { iXZ, iBase, iSize, iNrm, iSeed } = this.template;
    return { xz: iXZ, base: iBase, size: iSize, nrm: iNrm, seed: iSeed, drawn: this.drawn };
  }

  update(dt: number): void {
    /* the gate is config.forb: default FORBS_V1.enabled, `?dan=1` forces ON
     * for development shots, `?dan=0` forces OFF. */
    if (!this.config.forb) {
      this.group.visible = false;
      return;
    }
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const groundY = this.height.heightAt(camX, camZ);
    this.aglFade(groundY);
    if (this.camera.position.y - groundY > this.win.maxAglM + GROW_ABOVE_M && !this.config.forbDebug && this.draws > WARM_DRAWS) return;

    const ccx = Math.floor(camX / this.win.cellM);
    const ccz = Math.floor(camZ / this.win.cellM);
    const baked = this.bakeBudget(ccx, ccz);
    this.evictStale(ccx, ccz, dt);

    // Rebuild only when the camera moved (a still camera re-draws the same
    // buffer; the shader still animates wind and dissolve per frame).
    const mvx = camX - this.lastCamX;
    const mvz = camZ - this.lastCamZ;
    if (baked > 0 || mvx * mvx + mvz * mvz > 0.25 * 0.25) {
      this.lastCamX = camX;
      this.lastCamZ = camZ;
      this.rebuild(camX, camZ);
    }
    if (this.backend === 'webgpu' && this.draws <= WARM_DRAWS) this.warm();
    this.capFade(dt);
    this.telemetry(camX, camZ, groundY);
    if (this.backend === 'webgpu') syncForbTsl();
  }

  private warm(): void {
    const on = this.draws < WARM_DRAWS;
    if (on) this.mesh.visible = true;
    if (this.drawn > 0) return;
    this.template.iSize.fill(0, 0, 4);
    touchForbInstances(this.template.bgeo);
    this.template.bgeo.instanceCount = on ? 1 : 0;
  }

  /** AGL dissolve: flowers are the walking layer, but a hard gate pops the
   * whole field on/off - fade it through the shader's own screen-door
   * dissolve instead: 1 at/below maxAglM-0.5, 0 above maxAglM+0.5, draw
   * skipped only when fully dissolved. `?dandbg=1` pins the fade to 1 and
   * sets the probe uniforms (forced sizes, x10, magenta heads): one shot
   * separates "the draw is broken" (nothing) from "the look is buried"
   * (magenta blobs). */
  private aglFade(groundY: number): void {
    const agl = this.camera.position.y - groundY;
    const fade =
      this.config.forbDebug ? 1 : 1 - smoothstep(this.win.maxAglM - 0.5, this.win.maxAglM + 0.5, agl);
    this.mat.uniforms.uAglFade!.value = fade;
    this.mat.uniforms.uDbg!.value = this.config.forbDebug ? 1 : 0;
    this.mesh.visible = fade > 0.001 && !realKilled('FORB'); // RL2.11c arm: the forb card draw off
  }

  /** The far fade follows the instance cap (forbCapFade.ts: no whole-cell pop). */
  private capFade(dt: number): void {
    const u = this.mat.uniforms.uFarFade!.value as THREE.Vector2;
    this.farEff = applyCapFade(this.farEff, this.capD, dt, this.cfg.fade, this.win.cellM, u);
  }

  /** Bake budget: floor cells first, then until the ms cap (scatter rule: a
   * pure time budget buys nothing when the CPU is starved). Returns the
   * number of cells baked this frame. */
  private bakeBudget(ccx: number, ccz: number): number {
    const t0 = performance.now();
    let baked = 0;
    for (const off of this.offsets) {
      const cx = ccx + off.dx;
      const cz = ccz + off.dz;
      if (this.cells.has(cellKey(cx, cz))) continue;
      this.cells.set(cellKey(cx, cz), this.bakeCell(cx, cz));
      baked++;
      this.cellsThisSec++;
      if (baked >= this.win.bakeFloor && performance.now() - t0 > this.win.bakeBudgetMs) break;
    }
    return baked;
  }

  private bakeCell(cx: number, cz: number): Cell {
    const cell = bakeForbCell(
      this.config.seed,
      this.height,
      this.fields,
      this.cfg,
      cx,
      cz,
      this.win.cellM,
      WATER_V1.seaLevelM + WATER_V1.shore.vegFootM,
      this.comp
    );
    /* `?flowerLab=1` (docs/G10_FLOWERS.md): the placement rule's answer is
     * discarded. Only the cell under the lab spot carries plants, and they are
     * the fixed formation of config/flowerLab.ts; the seat plane still comes
     * from the height field, so the formation stands on the real ground. The
     * rows are metres from bakeForbCell's x0/z0, which is the CELL CENTRE. */
    if (!habitatOf(this.dem?.map).meadowFlowers) cell.plants = [];
    if (this.config.flowerLab) {
      const lab = flowerLabCell();
      cell.plants = cx === lab.cx && cz === lab.cz ? flowerLabPlants(this.config.seed) : [];
    }
    return cell;
  }

  /** Evict past the ring, once a second (a full Map sweep per frame is
   * waste; the ring is small and bounded anyway). */
  private evictStale(ccx: number, ccz: number, dt: number): void {
    this.secAccum += dt;
    if (this.secAccum < 1) return;
    this.secAccum -= 1;
    for (const [key, cell] of this.cells) {
      if (Math.abs(cell.cx - ccx) > this.half + 1 || Math.abs(cell.cz - ccz) > this.half + 1) {
        this.cells.delete(key);
      }
    }
    this.infoState.cellsPerS = this.cellsThisSec;
    this.cellsThisSec = 0;
    this.infoState.plants = this.drawn;
    this.infoState.cells = this.cells.size;
  }

  /** Per-frame rebuild: pick cells by distance, splat the mask, fill the
   * instance buffer to the cap. */
  private rebuild(camX: number, camZ: number): void {
    const drawR2 = (this.cfg.fade.farM + 1.5) * (this.cfg.fade.farM + 1.5);
    this.picked.length = 0;
    for (const cell of this.cells.values()) {
      const dx = cell.x0 - camX;
      const dz = cell.z0 - camZ;
      cell.d2 = dx * dx + dz * dz;
      if (cell.d2 <= drawR2) this.picked.push(cell);
    }
    /* Nearest cells fill first: at the plant cap the FARTHEST whole cell
     * drops (deterministic, tie by cell key) - never scattered plants, which
     * would thin the near field, the one thing this system exists for. */
    this.picked.sort((a, b) => a.d2 - b.d2 || cellKey(a.cx, a.cz) - cellKey(b.cx, b.cz));
    /* Re-anchor the mask window (whole texels -> world-static), clear, and
     * splat EVERY picked rosette - the instance cap must not decide who gets
     * grazed turf, or a capped frame would un-mow the far ring. */
    this.mask.reanchor(camX, camZ);
    this.mask.clear();
    for (const cell of this.picked) {
      for (const p of cell.plants) this.mask.splatRosette(cell.x0 + p.x, cell.z0 + p.z);
    }
    this.mask.upload();
    this.fillInstances(camX, camZ);
    touchForbInstances(this.template.bgeo);
    this.template.bgeo.instanceCount = this.drawn;
  }

  /** Write picked plants into the instance buffers, nearest cells first,
   * stopping at the cap; refresh the species census and per-species nearest. */
  private fillInstances(camX: number, camZ: number): void {
    const { iXZ, iBase, iSize, iNrm, iSeed } = this.template;
    const maxInst = this.win.maxInstances;
    let n = 0;
    this.capD = Infinity;
    for (const s of this.spNearest) s.d2 = Infinity;
    outer: for (const cell of this.picked) {
      const inv = 1 / Math.sqrt(1 + cell.gx * cell.gx + cell.gz * cell.gz);
      const nx = -cell.gx * inv;
      const nz = -cell.gz * inv;
      for (let pi = 0; pi < cell.plants.length; pi++) {
        if (n >= maxInst) {
          this.capD = Math.sqrt(cell.d2);
          break outer;
        }
        const p = cell.plants[pi]!;
        const wx = cell.x0 + p.x;
        const wz = cell.z0 + p.z;
        const seatY = cell.h0 + cell.gx * p.x + cell.gz * p.z;
        iXZ[n * 2] = wx;
        iXZ[n * 2 + 1] = wz;
        iBase[n * 4] = seatY;
        iBase[n * 4 + 1] = p.yaw;
        iBase[n * 4 + 2] = p.leafN;
        iBase[n * 4 + 3] = p.stemN;
        iSize[n * 4] = p.leafLen;
        iSize[n * 4 + 1] = p.stemH;
        iSize[n * 4 + 2] = p.headD * this.comp.headScale;
        iSize[n * 4 + 3] = p.jit;
        iNrm[n * 2] = nx;
        iNrm[n * 2 + 1] = nz;
        /* aSeed PACKS the species: floor(aSeed) = species id,
         * fract(aSeed) = the per-plant 0..1 seed (x0.999 keeps fract < 1 so
         * floor never drifts up). Integer hash of (cell, plant index): the
         * sway phase belongs to the plant's IDENTITY, not its buffer slot. */
        iSeed[n] =
          p.species +
          ((((cell.cx * 73856093) ^ (cell.cz * 19349663) ^ (pi * 83492791)) >>> 0) % 65536) /
            65536 *
            0.999;
        const ddx = wx - camX;
        const ddz = wz - camZ;
        const dd2 = ddx * ddx + ddz * ddz;
        const near = this.spNearest[p.species]!;
        if (dd2 < near.d2) {
          near.x = wx;
          near.y = seatY;
          near.z = wz;
          near.d2 = dd2;
        }
        n++;
      }
    }
    this.drawn = n;
    // species census of the DRAWN plants (floor of the packed aSeed)
    this.spHist[0] = 0;
    this.spHist[1] = 0;
    this.spHist[2] = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.floor(iSeed[i]!);
      if (s >= 0 && s <= 2) this.spHist[s] = (this.spHist[s] ?? 0) + 1;
    }
  }

  debugForbDump(sp: number, limit: number) { return dumpForbCells(this.picked, sp, limit); }
  private telemetry(_camX: number, _camZ: number, groundY: number): void {
    writeForbTelemetry(this.params.forb, {
      visible: this.mesh.visible, plants: this.drawn, instanceCount: this.template.bgeo.instanceCount,
      cells: this.cells.size, species: this.spHist, nearest: this.spNearest,
      camY: this.camera.position.y, groundY
    });
  }

  benchHide(hide: boolean): void {
    this.group.visible = !hide;
  }

  dispose(): void {
    this.group.remove(this.mesh);
    this.template.bgeo.dispose();
    this.mask.dispose();
    this.mat.dispose();
  }

  /** Telemetry for __STRAND.info() / the shots report (the C1 gate reads it). */
  info(): ForbInfo {
    return this.infoState;
  }
}

/** One-line factory for app/systems.ts. */
export function createForbSystem(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  params: Params,
  config: Config,
  dem: DemSource | null,
  backend: 'webgl' | 'webgpu' = 'webgl'
): ForbSystem {
  return new ForbSystem(scene, camera, params, config, dem, backend);
}
