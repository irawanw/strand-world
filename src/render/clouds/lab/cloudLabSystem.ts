/* cloudLabSystem.ts - the STRAND system that turns Cloud Lab into the sky's cloud.
 * Purpose: own the volumetric cloud layer's lifecycle, bake policy and equirect
 * cloud map; publish it through U.uCloudLabTex + U.uCloudLabOn so lib/clouds.glsl
 * composites it in the sky dome, the sea's mirror and the terrain haze.
 * Inputs: a WebGLRenderer or WebGPURenderer (picked into cloudLabGlDevice.ts /
 * cloudLabWebGpu.ts), the camera (world position -> cloud-local km eye), the
 * shared U light/sky/time uniforms (written by render/light.ts), config/cloudLab.ts
 * knobs, and the Cloud Lab noise tile next to this file.
 * Outputs: U.uCloudLabTex (RGBA16F, premultiplied cloud radiance + transmittance
 * in upper-hemisphere equirect), U.uCloudLabOn = 1 once a map exists, and the
 * backend device's map texture. `ready` resolves after the noise tile is loaded and
 * the device volumes/passes exist; a failure logs and leaves the old cloud sheet active.
 * Invariants: the map is traced in world-direction space from the local eye;
 * field bake reruns only when family/seed/erosion changes, light bake when the
 * sun direction moves past 1 degree or extinction changes. A full map traces
 * on load/bake; otherwise horizontal row bands refresh continuously so every
 * texel averages CLOUD_LAB_V1.updateHz without a one-frame hitch (updateHz 0
 * traces only on bake/camera move past moveM). The raw GL passes leave their
 * state for renderer.resetState() in the same call.
 * How to change safely: never replace the U uniform objects (bind by .value);
 * keep the direction mapping in sync with cloudLabUV() in lib/clouds.glsl. */
import * as THREE from 'three';
import type { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu';
import type { System } from '../../../app/systems';
import type { Config } from '../../../core/config';
import { CLOUD_LAB_V1 } from '../../../config/cloudLab';
import { CLOUD_LAB_CLOUDS, type CloudLabCloud } from './cloudLabCatalog';
import { bakeDetailTile, CLOUD_LAB_DETAIL_SIZE } from './cloudLabDetail';
import { buildForm, type CloudLabForm } from './cloudLabForm';
import type { CloudLabCommon, CloudLabTrace } from './cloudLabGpu';
import type { CloudLabDevice } from './cloudLabDevice';
import { CloudLabGlDevice } from './cloudLabGlDevice';
import { CloudLabWebGpuDevice } from './cloudLabWebGpu';
import { U } from '../../shared/uniforms';
import { bindCloudLabTexTsl, bindCloudShadowMapTsl, cloudShadowMapUsed, syncCloudLabTsl, syncCloudShadowMapTsl } from '../../tsl/cloudShadowTsl';
import { CloudShadowMap } from './cloudShadowMap';
import { postArmed } from '../../post/postSystem';
import { setCloudScreenHook, type CloudScreenHook } from '../../post/postSystemWebGpu';
import { CloudScreenWebGpu } from '../screen/cloudScreenWebGpu';
import type { Params } from '../../../app/params';
import { urlParam } from '../../../core/urlQuery';
import cellsUrl from './cells.dat?url';
const CELLS_BYTES = 96 ** 3 * 4;
const LIGHT_COS_THRESHOLD = Math.cos((1 * Math.PI) / 180);
function mapSize(config: Config, screenPass: boolean): [number, number] {
  const scale = config.quality === 'low' ? 0.75 : config.quality === 'high' ? 1.25 : 1;
  const base = screenPass ? CLOUD_LAB_V1.mapWidthScreen : CLOUD_LAB_V1.mapWidth;
  const width = Math.max(128, Math.round(base * scale));
  return [width, Math.max(32, Math.round(width / 4))];
}
class CloudLabSystem implements System {
  readonly name = 'cloudLab';
  readonly ready: Promise<void>;
  private readonly camera: THREE.Camera;
  private readonly device: CloudLabDevice;
  private readonly webgpu: WebGPURenderer | null;
  private readonly webgpuDevice: CloudLabWebGpuDevice | null;
  private readonly params: Params;
  private readonly placeholder: THREE.Texture;
  private readonly sunKey = new THREE.Vector3();
  private readonly lastSun = new THREE.Vector3();
  private readonly lastMapCam = new THREE.Vector3(Number.POSITIVE_INFINITY, 0, 0);
  private readonly mapW: number;
  private readonly mapH: number;
  private loaded = false;
  private disposed = false;
  private failed = false;
  private hasLight = false;
  private formKey = '';
  private fieldKey = '';
  private lastExtinction = -1;
  private formOffset: [number, number, number] = [0, 0, 0];
  private mapDirty = true;
  private traceRow = 0;
  private traceCarry = 0;
  private lastTraceClock = -1;
  private budgetRays = 1;
  /** A0 debug: ?cloudFreeze=1 holds uTrace.timing.x at its boot value. */
  private freezeSeconds: number | null = null;
  private screen: CloudScreenWebGpu | null = null;
  private shadowMap: CloudShadowMap | null = null;
  private screenHook: CloudScreenHook | null = null;
  constructor(
    renderer: THREE.WebGLRenderer | WebGPURenderer,
    camera: THREE.Camera,
    config: Config,
    params: Params
  ) {
    this.camera = camera;
    this.params = params;
    this.placeholder = U.uCloudLabTex.value;
    const webgl = (renderer as { isWebGLRenderer?: boolean }).isWebGLRenderer === true;
    this.webgpu = webgl ? null : (renderer as WebGPURenderer);
    [this.mapW, this.mapH] = mapSize(config, !webgl && postArmed());
    this.budgetRays = this.mapW * 4;
    if (webgl) {
      this.device = new CloudLabGlDevice(renderer as THREE.WebGLRenderer, this.mapW, this.mapH);
      this.webgpuDevice = null;
    } else {
      this.device = new CloudLabWebGpuDevice(renderer as WebGPURenderer, this.mapW, this.mapH);
      this.webgpuDevice = this.device as CloudLabWebGpuDevice;
    }
    U.uCloudLabTex.value = this.device.texture;
    bindCloudLabTexTsl(this.device.texture);
    this.ready = this.load();
  }
  /** Fetch the Cloud Lab noise tile once; the device owns its GPU maps. */
  private async load(): Promise<void> {
    try {
      const response = await fetch(cellsUrl);
      if (!response.ok) throw new Error(`noise tile HTTP ${response.status}`);
      const cells = new Uint8Array(await response.arrayBuffer());
      if (cells.length !== CELLS_BYTES) throw new Error(`noise tile is ${cells.length} bytes, expected ${CELLS_BYTES}`);
      if (this.disposed) return;
      this.device.setCells(cells);
      // A3: bake the 32^3 tileable Worley fBm detail volume once at boot.
      const detail = bakeDetailTile(CLOUD_LAB_V1.seed);
      this.device.setDetail(detail.data);
      console.info(`[cloudLab] detail ${CLOUD_LAB_DETAIL_SIZE}^3 ${(detail.data.length / 1048576).toFixed(3)} MB baked in ${detail.bakeMs.toFixed(1)} ms`);
      const res = this.webgpuDevice?.screenResources();
      if (this.webgpu && res && cloudShadowMapUsed()) {
        this.shadowMap = new CloudShadowMap(this.webgpu, res);
        bindCloudShadowMapTsl(this.shadowMap.texture(), this.shadowMap.halfExtentKm());
      }
      this.loaded = true;
      this.setupScreen();
    } catch (error) {
      this.failed = true;
      console.error(`[cloudLab] disabled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  private buildCommon(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number): CloudLabCommon {
    return {
      span: [...cloud.span] as [number, number, number],
      center: cloud.centre,
      offset: this.formOffset,
      sun: [sun.x, sun.y, sun.z],
      extinction,
      erosion: CLOUD_LAB_V1.erosion,
      kind: cloud.kind,
    };
  }
  private cameraMovedTooFar(): boolean {
    return this.lastMapCam.distanceToSquared(this.camera.position) > CLOUD_LAB_V1.moveM ** 2;
  }
  /** Re-trace the equirect cloud map after any needed field/light bake. */
  private renderLayer(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number): boolean {
    if (!this.loaded) return false;
    const cfg = CLOUD_LAB_V1;
    const now = U.uTime.value;
    const nextFormKey = `${cfg.family}|${cfg.seed}`;
    let fieldChanged = false; // set when the form changes
    if (nextFormKey !== this.formKey) {
      let form: CloudLabForm;
      try {
        form = buildForm(cfg.family, cfg.seed);
      } catch (error) {
        console.error(`[cloudLab] form failed: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
      this.device.setForm(form.data);
      this.formOffset = form.offset; this.formKey = nextFormKey; fieldChanged = true;
    }
    const nextFieldKey = `${this.formKey}|${cfg.erosion}`;
    if (fieldChanged || nextFieldKey !== this.fieldKey) {
      this.device.bakeField(this.buildCommon(cloud, sun, extinction));
      this.fieldKey = nextFieldKey;
      this.hasLight = false;
      this.mapDirty = true;
      this.traceRow = 0;
    }
    const lightNeeds =
      !this.hasLight ||
      Math.abs(extinction - this.lastExtinction) > 1e-6 ||
      this.lastSun.dot(sun) < LIGHT_COS_THRESHOLD;
    if (lightNeeds) {
      this.device.bakeLight(this.buildCommon(cloud, sun, extinction));
      this.hasLight = true; this.lastExtinction = extinction; this.lastSun.copy(sun); this.mapDirty = true; this.traceRow = 0;
    }
    if (this.webgpuDevice) return this.traceMapBanded(cloud, sun, extinction);
    return this.traceMapLegacy(cloud, sun, extinction, now);
  }
  /** WebGL path: unchanged full-map trace on bake/camera move + time-based sweep. */
  private traceMapLegacy(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number,
    now: number): boolean {
    const cfg = CLOUD_LAB_V1;
    if (this.mapDirty) {
      this.traceMap(cloud, sun, extinction, 0, this.mapH);
      this.mapDirty = false;
      this.traceRow = 0;
      this.traceCarry = 0;
      this.lastTraceClock = now;
      this.lastMapCam.copy(this.camera.position);
      return true;
    }
    if (cfg.updateHz <= 0) {
      if (!this.cameraMovedTooFar()) {
        this.lastTraceClock = now;
        return false;
      }
      this.traceMap(cloud, sun, extinction, 0, this.mapH);
      this.lastMapCam.copy(this.camera.position);
      this.lastTraceClock = now;
      return true;
    }
    const dt = this.lastTraceClock < 0 || now < this.lastTraceClock
      ? 0
      : Math.min(now - this.lastTraceClock, 0.08);
    this.lastTraceClock = now;
    if (dt <= 0) return false;
    this.traceCarry += this.mapH * cfg.updateHz * dt;
    let rows = Math.floor(this.traceCarry);
    if (rows < 1) return false;
    this.traceCarry -= rows;
    if (rows >= this.mapH) {
      rows = this.mapH;
      this.traceCarry = 0;
    }
    const rowStart = this.traceRow;
    const rowCount = Math.min(rows, this.mapH - rowStart);
    this.traceMap(cloud, sun, extinction, rowStart, rowCount);
    this.traceRow = rowStart + rowCount;
    if (this.traceRow >= this.mapH) this.traceRow = 0;
    return true;
  }
  /** WebGPU path (C4): never trace the whole map at once. Row bands sized by a
   * ray budget (adapted from the last measured band ms) fill a dirty map from
   * row 0 (horizon) upward keeping old texels, then keep sweeping when
   * updateHz > 0; updateHz 0 traces only on bake / camera move. */
  private traceMapBanded(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number): boolean {
    const cfg = CLOUD_LAB_V1;
    if (cfg.updateHz <= 0 && this.cameraMovedTooFar()) {
      this.mapDirty = true;
      this.traceRow = 0;
      this.lastMapCam.copy(this.camera.position);
    }
    if (!this.mapDirty && cfg.updateHz <= 0) return false;
    const last = this.webgpuDevice?.mapRecentMs() ?? 0;
    if (last > 0) {
      if (last > cfg.mapMsBudget) {
        this.budgetRays = Math.max(this.mapW, Math.floor(this.budgetRays * 0.5));
      } else if (last < cfg.mapMsBudget * 0.5) {
        this.budgetRays = Math.min(this.mapW * cfg.mapMaxRows, Math.floor(this.budgetRays * 1.5));
      }
    }
    const maxRows = Math.min(this.mapH, cfg.mapMaxRows);
    const rowStart = this.traceRow;
    let rows = Math.max(1, Math.min(maxRows, Math.floor(this.budgetRays / this.mapW)));
    rows = Math.min(rows, this.mapH - rowStart);
    this.traceMap(cloud, sun, extinction, rowStart, rows);
    this.traceRow = rowStart + rows;
    if (this.traceRow >= this.mapH) {
      this.traceRow = 0;
      this.mapDirty = false;
      this.lastMapCam.copy(this.camera.position);
    }
    return true;
  }
  /** The per-frame Cloud Lab trace block (map rows and the screen pass share it). */
  private buildTrace(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number,
    rowStart: number, rowCount: number): CloudLabTrace {
    const cfg = CLOUD_LAB_V1; const c = this.camera.position;
    const localEye: [number, number, number] = [(c.x - cfg.originX) / 1000,
      (c.y - cfg.originY) / 1000, (c.z - cfg.originZ) / 1000];
    const key = U.uKeyColor.value; const sky = U.uSkyColor.value; const bounce = U.uGroundColor.value;
    const astro = U.uSunDir.value; const sp = U.uSkyParams.value; const st = U.uSkyTune.value;
    const pinned = urlParam('cloudFreezeT');
    if (pinned !== null && this.freezeSeconds === null) this.freezeSeconds = Number(pinned);
    if (this.freezeSeconds === null && urlParam('cloudFreeze') === '1') this.freezeSeconds = U.uTime.value * cfg.wind;
    return {
      ...this.buildCommon(cloud, sun, extinction),
      width: this.mapW,
      height: this.mapH,
      rowStart,
      rowCount,
      eye: localEye,
      astroSun: [astro.x, astro.y, astro.z],
      // A5 one sun: terrain irradiance is U.uKeyColor, so uTrace.direct is the
      // SAME radiance (ratio 1.0) and both pass through the same post exposure.
      direct: [key.r, key.g, key.b],
      sky: [sky.r, sky.g, sky.b],
      bounce: [bounce.r * cfg.bounceGain, bounce.g * cfg.bounceGain, bounce.b * cfg.bounceGain],
      skyParams: [sp.x, sp.y, sp.z, sp.w],
      skyTune: [st.x, st.y, st.z, st.w],
      skyMoon: U.uSkyMoon.value,
      seconds: this.freezeSeconds ?? U.uTime.value * cfg.wind,
      scattering: cfg.scattering,
      haze: cfg.haze,
      quality: cfg.quality,
      flow: [cfg.shear, cfg.lift, cfg.swirl],
    };
  }
  /** Trace rows [rowStart, rowStart + rowCount) of the equirect cloud map. */
  private traceMap(
    cloud: CloudLabCloud,
    sun: THREE.Vector3,
    extinction: number,
    rowStart: number,
    rowCount: number
  ): void {
    this.device.trace(this.buildTrace(cloud, sun, extinction, rowStart, rowCount));
  }

  /** WebGPU screen pass: create it once the volumes exist, register the composite hook. */
  private setupScreen(): void {
    if (!this.webgpu || !this.webgpuDevice || !postArmed()) return;
    const res = this.webgpuDevice.screenResources();
    if (!res) return;
    try {
      this.screen = new CloudScreenWebGpu(this.webgpu, this.camera, res);
      const hook: CloudScreenHook = {
        trace: (depth) => this.traceScreen(depth),
        apply: () => this.applyScreen()
      };
      this.screenHook = hook;
      setCloudScreenHook(hook);
      U.uCloudScreenOn.value = 1;
    } catch (error) {
      this.disableScreen(error);
    }
  }

  /** Push this frame's cloud params to the screen pass (called before the main draw). */
  private updateScreen(cloud: CloudLabCloud, sun: THREE.Vector3, extinction: number): void {
    if (!this.screen) return;
    try {
      this.screen.update(this.buildCommon(cloud, sun, extinction),
        this.buildTrace(cloud, sun, extinction, 0, 0));
    } catch (error) {
      this.disableScreen(error);
    }
  }

  /** Composite hook: raw screen compute after the scene drew (never throws into post). */
  private traceScreen(depth: THREE.DepthTexture): void {
    if (!this.screen || this.failed) return;
    try {
      this.screen.trace(depth);
    } catch (error) {
      this.disableScreen(error);
    }
  }

  /** Composite hook: full-res upsample compute, returns the scene blend material. */
  private applyScreen(): readonly MeshBasicNodeMaterial[] | null {
    if (!this.screen || this.failed) return null;
    try {
      return this.screen.applyResult();
    } catch (error) {
      this.disableScreen(error);
      return null;
    }
  }

  /** Any screen failure logs once and falls back to the map path (R2: warn, not error). */
  private disableScreen(error: unknown): void {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(`[cloudLab] screen pass disabled: ${msg}`);
    if (this.screenHook) setCloudScreenHook(null);
    this.screenHook = null;
    this.screen?.dispose();
    this.screen = null;
    U.uCloudScreenOn.value = 0;
  }

  /** Publish the rolling GPU ms of the cloud passes for __STRAND.info().cloudMs. */
  private publishCloudMs(): void {
    const r = (x: number): number => Math.round(x * 1000) / 1000;
    this.params.cloudMs = {
      screen: this.screen ? r(this.screen.screenMs()) : 0,
      apply: this.screen ? r(this.screen.applyMs()) : 0,
      map: this.webgpuDevice ? r(this.webgpuDevice.mapMs()) : 0,
    };
  }
  update(): void {
    /* render() below does the per-frame bake/trace work. */
  }
  render(): void {
    if (this.disposed || this.failed || !this.loaded) return;
    const cloud = CLOUD_LAB_CLOUDS[CLOUD_LAB_V1.family];
    this.sunKey.copy(U.uKeyDir.value);
    const extinction = cloud.extinction * CLOUD_LAB_V1.density;
    try {
      this.renderLayer(cloud, this.sunKey, extinction);
      if (!this.failed && this.loaded && this.hasLight) {
        this.updateScreen(cloud, this.sunKey, extinction);
        this.shadowMap?.update(new THREE.Vector3(CLOUD_LAB_V1.originX, CLOUD_LAB_V1.originY,
          CLOUD_LAB_V1.originZ), U.uSunDir.value, extinction * 0.45 * CLOUD_LAB_V1.shade, this.camera.position);
        const slots = this.shadowMap?.slots() ?? [0, 0.5];
        syncCloudShadowMapTsl(this.shadowMap?.blend() ?? 1, slots, this.shadowMap?.centres());
      }
    } catch (error) {
      this.failed = true;
      console.error(`[cloudLab] render failed: ${error instanceof Error ? error.message : String(error)}`);
      U.uCloudLabOn.value = 0;
    }
    if (this.failed) {
      this.publishCloudMs();
      syncCloudLabTsl();
      return;
    }
    if (U.uCloudLabOn.value < 0.5 && this.hasLight) {
      U.uCloudLabTex.value = this.device.texture;
      U.uCloudLabOn.value = 1;
    }
    if (U.uCloudLabOn.value > 0.5) {
      U.uFogBank.value = 0;
      syncCloudLabTsl();
    }
    this.publishCloudMs();
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loaded = false;
    if (this.screenHook) setCloudScreenHook(null);
    this.screenHook = null;
    this.screen?.dispose();
    this.screen = null;
    U.uCloudScreenOn.value = 0;
    this.device.dispose();
    U.uCloudLabTex.value = this.placeholder;
    U.uCloudLabOn.value = 0;
    syncCloudLabTsl();
  }
}
export function createCloudLabSystem(
  renderer: THREE.WebGLRenderer | WebGPURenderer,
  camera: THREE.Camera,
  config: Config,
  params: Params
): System {
  if (!(CLOUD_LAB_V1.enabled && config.clouds)) return { name: 'cloudLab', update: () => {} };
  try {
    return new CloudLabSystem(renderer, camera, config, params);
  } catch (error) {
    console.error(`[cloudLab] disabled: ${error instanceof Error ? error.message : String(error)}`);
    return { name: 'cloudLab', update: () => {} };
  }
}