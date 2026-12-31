/* oceanSim.ts - our handle on the vendored FFT sea.
 * Purpose: wrap `src/third_party/ultra-water/OceanSim.ts` (the port of ultra-water's
 * `src/water/OceanSim.js`, MIT) behind the small contract `render/water/waterSurface.ts`
 * needs: a spectrum re-baked only when the MEAN wind or a spectrum knob moved, a
 * fixed-step clock, the per-frame cascade textures, and the sea state `params.ocean`.
 *
 * Inputs: the renderer, the world seed (the spectrum's RNG), `WATER_V1.fft` and
 * `WIND_V1` - both read live every frame, so a lil-gui drag re-tunes the sea.
 * Outputs: `slope[]` - four cascade slope textures, RGBA = (dh/dx, dh/dz, dh/dx^2,
 * dh/dz^2), mipmapped and tiled at `lengths[c]` metres, which is exactly what
 * `shaders/water.frag.glsl` samples; `displacement[]` (x, y, z, foam) is produced and
 * left for the displacement draw; `state` for `__STRAND.info()` and the shot report.
 *
 * Wind: the spectrum is a MEAN-wind state, so the re-bake runs only
 * when the mean moved past `reSpectrumMinMps` (0.5 m/s) or `reSpectrumMinDeg` (5 deg),
 * or when a spectrum knob in `WATER_V1.fft` changed. A gust is ~250 m across and
 * crosses a point in ~42 s, so a mean-wind sea is the right object; the local
 * steepening is a shader effect on the chop cascades (`fft.gustSteep`).
 * Directions: our headings are meteorological - the direction the wind blows TOWARD,
 * degrees from north (-Z) clockwise toward east (+X), the same convention as
 * `WIND_V1.dirDeg` (`world/wind.ts baseDir` returns the unit vector (sin h, -cos h)).
 * The sim wants the WAVE-VECTOR angle theta measured from +X toward +Z (`theta =
 * atan2(k.y, k.x)` in its own init shader, and the directional lobe peaks at theta =
 * the angle we pass), and in deep water a wave travels along k, so crest travel =
 * (cos theta, sin theta) = (sin h, -cos h) means theta = h - 90. `fftWindDirectionDeg`
 * is that one subtraction; `oceanSim.test.ts` pins it against the derivation, because
 * a silent mirror or quarter-turn of the sea is the bug most likely to be introduced
 * here. The source's own default (20 deg) is our heading 110, which is the pair the
 * test keeps equivalent.
 * Determinism (AGENTS.md): the spectrum's RNG seed is `seed ^ hashString('water.fft')`,
 * so `?seed=7` reproduces one and the same chop in every screenshot; the sim clock
 * advances by the frame dt times `fft.timeScale` only.
 * Cost: per update 1 evolve + 16 FFT stages + 4 assemble = 21 fullscreen draws at
 * 256x1024, plus 1 init draw per re-bake; ~0.45 ms on an RTX 3060 per the source's own
 * measurement. `fft.framesPerUpdate` buys that back on a CPU renderer by running the
 * pipeline every k-th frame with dt scaled by k, so the sea's TIME still advances at
 * one second per second.
 * Invariants: the sim tiles in world XZ by construction (uv = world / cascade length),
 * so following the camera cannot slide the waves; the cascade count is fixed at 4 by
 * the engine, and the shader binds exactly four samplers - change one, change the
 * other.
 * How to change safely: the engine is vendored - put new spectrum maths in it only as
 * a marked PORT EDIT, and keep `slope` at (dh/dx, dh/dz, dh/dx^2, dh/dz^2) or update
 * `cascadeSlope`/the mss block in `water.frag.glsl` in the same commit. The
 * displacement/slope arrays are re-pointed between two parity textures every update,
 * so the surface must refresh its sampler uniforms every frame, not only on rebind. */
import * as THREE from 'three';
import { WATER_V1 } from '../../config/water';
import { WIND_V1 } from '../../config/wind';
import { hashString } from '../../core/rng';
import { urlParam } from '../../core/urlQuery';
import { registerSeaDraw, registerSeaTarget } from './seaParity';
import { OceanSimTsl } from './OceanSimTsl';
import type { WebGPURenderer } from 'three/webgpu';
import {
  CASCADE_LENGTHS,
  OceanSim,
  defaultOceanParams,
  type OceanParams
} from '../../third_party/ultra-water/OceanSim';

/** Our meteorological heading (toward, deg from north, clockwise to east) -> the
 * sim's wave-vector angle in degrees, wrapped to (-180, 180]. See the header: theta
 * = h - 90 because a deep-water wave travels along k and k's angle is measured from
 * +X toward +Z. */

/** Runs the FFT every `fft.framesPerUpdate` calls and hands it ALL the time banked since the
 *  last run, so the sea's clock is exact even when the per-frame dt varies (the water step
 *  runs once per rendered frame with the summed fixed steps). Shared by both backends. */
class FftGate {
  private frame = 0;
  private bank = 0;
  /** The dt to simulate now, or null on a skipped call. */
  take(dt: number): number | null {
    this.frame++;
    this.bank += dt;
    if (this.frame % Math.max(1, Math.round(WATER_V1.fft.framesPerUpdate)) !== 0) return null;
    const out = this.bank;
    this.bank = 0;
    return out;
  }
}

export function fftWindDirectionDeg(dirDegToward: number): number {
  return wrapDeg(dirDegToward - 90);
}

/** Smallest absolute angle between two headings, degrees (0..180). The re-bake gate
 * reads this, so a slider dragged across +-180 must not look like a 358 deg turn. */
export function angleDeltaDeg(a: number, b: number): number {
  const d = Math.abs(wrapDeg(a) - wrapDeg(b));
  return d > 180 ? 360 - d : d;
}

function wrapDeg(d: number): number {
  let x = d % 360;
  if (x <= -180) x += 360;
  if (x > 180) x -= 360;
  return x;
}

/** The sea state the debug panel and `__STRAND.info()` show. `bakes` counts spectrum
 * inits (a GUI drag should move it in steps, not per frame); `ms` is the exponential
 * average of one update's wall time on the CPU side (the GPU work is queued). */
export interface OceanState {
  windMps: number;
  windDirDeg: number;
  bakes: number;
  updates: number;
  ms: number;
}

export interface OceanSimHandle {
  /** Cascade slope textures (dh/dx, dh/dz, dh/dx^2, dh/dz^2), longest tile first.
   * Re-pointed every update by the engine's parity swap: read, never keep. */
  readonly slope: THREE.Texture[];
  /** Cascade displacement (x, y, z, foam) - produced now, drawn in PO2. */
  readonly displacement: THREE.Texture[];
  /** Tile length of each cascade in metres: uv = world XZ / lengths[c]. */
  readonly lengths: readonly number[];
  /** Live telemetry, handed to `params.ocean` by reference. */
  readonly state: OceanState;
  /** Advance the sea by `dt` seconds of real time. Runs the pipeline every
   * `fft.framesPerUpdate`-th call with dt scaled by the same factor. */
  update(dt: number): void;
  dispose(): void;
}

class OceanSimSystem implements OceanSimHandle {
  readonly lengths = CASCADE_LENGTHS;
  readonly state: OceanState;

  private readonly params: OceanParams;
  private readonly sim: OceanSim;
  // The last spectrum we baked, as the hysteresis gate reads it.
  private bakedSpeed: number;
  private bakedDirDeg: number;
  private bakedKnobs: number;
  private readonly gate = new FftGate();
  /** Debug-only fixed sim time for parity dumps; null keeps the live clock. */
  private readonly frozenT: number | null;
  private readonly probeStages: number | null;
  private probed = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    seed: number
  ) {
    this.params = oceanParams();
    this.sim = new OceanSim(this.renderer, this.params);
    // One world seed, one chop pattern (AGENTS.md determinism): the pattern only
    // changes on the next re-bake, which is what `setSeed` asks for.
    this.sim.setSeed(seed ^ hashString('water.fft'));
    const t = urlParam('seaT');
    this.frozenT = t !== null && Number.isFinite(Number(t)) ? Number(t) : null;
    // The vendored file stays byte-for-byte pinned: read its private targets here.
    const tg = this.sim as unknown as {
      h0RT: THREE.WebGLRenderTarget; ping: THREE.WebGLRenderTarget;
      pong: THREE.WebGLRenderTarget; out: THREE.WebGLRenderTarget[][];
    };
    registerSeaTarget('h0', tg.h0RT);
    const ps = urlParam('fftStage');
    this.probeStages = ps !== null && Number.isFinite(Number(ps)) ? Math.max(0, Math.min(16, Number(ps))) : null;
    // Harness-only evolve draw: the vendored engine overwrites ping with the 16 FFT
    // stages, so the oracle must read it immediately after the evolve pass.
    registerSeaDraw('pingEvolve', (time: number) => {
      const e = this.sim as unknown as {
        evolveMat: THREE.ShaderMaterial; quad: { material: THREE.Material; render(r: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget): void };
      };
      e.evolveMat.uniforms.uTime!.value = time;
      e.quad.material = e.evolveMat;
      e.quad.render(this.renderer, tg.ping);
    });
    registerSeaTarget('ping', tg.ping);
    registerSeaTarget('pong', tg.pong);
    for (let c = 0; c < tg.out.length; c++) {
      registerSeaTarget(`out${c}a`, tg.out[c]![0]!);
      registerSeaTarget(`out${c}b`, tg.out[c]![1]!);
    }
    this.state = {
      windMps: WIND_V1.speedMps,
      windDirDeg: WIND_V1.dirDeg,
      bakes: 0,
      updates: 0,
      ms: 0
    };
    this.bakedSpeed = WIND_V1.speedMps;
    this.bakedDirDeg = WIND_V1.dirDeg;
    this.bakedKnobs = this.knobSignature();
  }

  get slope(): THREE.Texture[] {
    return this.sim.slope;
  }

  get displacement(): THREE.Texture[] {
    return this.sim.displacement;
  }

  /** Everything in `WATER_V1.fft` the spectrum consumes, as one cheap number. A GUI
   * drag changes it; the comparison is what lets a 60 Hz panel stay free of re-bakes
   * without diffing the object every frame. Deliberately excludes the shader-only
   * knobs (gustSteep, mss*, glint*), which cost nothing to re-read. */
  private knobSignature(): number {
    const g = WATER_V1.fft;
    return (
      g.fetchKm * 1e6 +
      g.gamma * 1e5 +
      g.spreadBlend * 1e4 +
      g.windSwell * 1e3 +
      g.shortWavesFade * 1e2 +
      g.capillaryFade * 1e1 +
      g.waveScale +
      g.swellScale * 1e-1 +
      g.swellWindSpeedMps * 1e-2 +
      g.swellFetchKm * 1e-3 +
      g.swellSwell * 1e-4 +
      g.choppiness * 1e-5 +
      g.timeScale * 1e-6
    );
  }

  private rebake(): void {
    const g = WATER_V1.fft;
    this.params.windSpeed = this.bakedSpeed;
    this.params.windDirection = fftWindDirectionDeg(this.bakedDirDeg);
    this.params.fetchKm = g.fetchKm;
    this.params.spreadBlend = g.spreadBlend;
    this.params.windSwell = g.windSwell;
    this.params.gamma = g.gamma;
    this.params.shortWavesFade = g.shortWavesFade;
    this.params.capillaryFade = g.capillaryFade;
    this.params.waveScale = g.waveScale;
    this.params.swellScale = g.swellScale;
    this.params.swellWindSpeed = g.swellWindSpeedMps;
    // The swell keeps its own heading in the source; ours is a config heading in the
    // same convention, so a GUI drag on it slews the long waves independently.
    this.params.swellDirection = fftWindDirectionDeg(g.swellDirectionDeg);
    this.params.swellFetchKm = g.swellFetchKm;
    this.params.swellSwell = g.swellSwell;
    this.params.choppiness = g.choppiness;
    this.params.foamRecovery = g.foamRecovery;
    this.params.timeScale = g.timeScale;
    this.sim.dirty = true; // the engine re-inits at the top of its next update
    this.state.bakes++;
  }

  update(dt: number): void {
    if (this.probeStages !== null && !this.probed) {
      const e = this.sim as unknown as {
        evolveMat: THREE.ShaderMaterial; fftMat: THREE.ShaderMaterial;
        quad: { material: THREE.Material; render(r: THREE.WebGLRenderer, t: THREE.WebGLRenderTarget): void };
        ping: THREE.WebGLRenderTarget; pong: THREE.WebGLRenderTarget; updateSpectrum(): void;
      };
      e.updateSpectrum();
      const t = urlParam('seaT');
      e.evolveMat.uniforms.uTime!.value = t !== null ? Number(t) : 0;
      e.quad.material = e.evolveMat; e.quad.render(this.renderer, e.ping);
      let src = e.ping, dst = e.pong;
      for (let k = 0; k < this.probeStages; k++) {
        const u = e.fftMat.uniforms;
        u.uVertical!.value = k >= 8 ? 1 : 0;
        u.uSub!.value = 1 << ((k % 8) + 1);
        u.uIn0!.value = src.textures[0]; u.uIn1!.value = src.textures[1];
        e.quad.material = e.fftMat; e.quad.render(this.renderer, dst);
        [src, dst] = [dst, src];
      }
      registerSeaTarget('fftStage', src);
      this.probed = true;
      return;
    }
    if (this.probeStages !== null) return;
    // The MEAN wind only, never the gust: one re-bake is a 256x1024 spectrum init,
    // and a gust crosses in ~42 s, so re-baking per gust would cost 21 draws per
    // frame for no visible change.
    const speed = Math.max(0, WIND_V1.speedMps);
    const dirDeg = Number.isFinite(WIND_V1.dirDeg) ? WIND_V1.dirDeg : this.bakedDirDeg;
    const signature = this.knobSignature();
    if (
      Math.abs(speed - this.bakedSpeed) >= WATER_V1.fft.reSpectrumMinMps ||
      angleDeltaDeg(dirDeg, this.bakedDirDeg) >= WATER_V1.fft.reSpectrumMinDeg ||
      signature !== this.bakedKnobs
    ) {
      this.bakedSpeed = speed;
      this.bakedDirDeg = dirDeg;
      this.bakedKnobs = signature;
      this.rebake();
    }
    this.state.windMps = speed;
    this.state.windDirDeg = dirDeg;

    const stepDt = this.gate.take(dt);
    if (stepDt === null) return;
    const t0 = performance.now();
    // The engine re-inits the 256x1024 spectrum at the top of any update that
    // begins with `dirty` set - our gate above, or the seed write at boot. Count
    // what actually happens rather than what we asked for, so `bakes: 1` at frame
    // one is a real fact in the shot report.
    if (this.sim.dirty) this.state.bakes++;
    // Skipped frames still advance sim time: the sea keeps flowing at one second
    // per second while the pipeline runs every k-th frame.
    if (this.frozenT !== null) this.sim.time = this.frozenT;
    this.sim.update(this.frozenT !== null ? 0 : stepDt);
    // PORT NOTE: the engine's fullscreen passes leave their cascade target bound
    // (three.js restores only the target that was active when a render call began,
    // and here that was the previous pass). Without this the whole frame is drawn
    // into cascade 3's texture and the canvas keeps last frame's black.
    this.renderer.setRenderTarget(null);
    this.state.ms += (performance.now() - t0 - this.state.ms) * 0.1;
    this.state.updates++;
  }

  dispose(): void {
    this.sim.dispose();
  }
}


function oceanParams(): OceanParams {
  const f = WATER_V1.fft;
  return {
    ...defaultOceanParams(),
    windSpeed: WIND_V1.speedMps,
    windDirection: fftWindDirectionDeg(WIND_V1.dirDeg),
    fetchKm: f.fetchKm,
    spreadBlend: f.spreadBlend,
    windSwell: f.windSwell,
    gamma: f.gamma,
    shortWavesFade: f.shortWavesFade,
    capillaryFade: f.capillaryFade,
    waveScale: f.waveScale,
    swellScale: f.swellScale,
    swellWindSpeed: f.swellWindSpeedMps,
    swellDirection: fftWindDirectionDeg(f.swellDirectionDeg),
    swellFetchKm: f.swellFetchKm,
    swellSwell: f.swellSwell,
    choppiness: f.choppiness,
    foamRecovery: f.foamRecovery,
    timeScale: f.timeScale
  };
}

class OceanSimTslSystem implements OceanSimHandle {
  readonly lengths = CASCADE_LENGTHS;
  readonly state: OceanState;
  private readonly sim: OceanSimTsl;
  private readonly frozenT: number | null;
  /** The `fft.framesPerUpdate` counter (same rule as the WebGL sim below). */
  private readonly gate = new FftGate();

  constructor(renderer: WebGPURenderer, seed: number) {
    this.sim = new OceanSimTsl(renderer, oceanParams());
    this.sim.setSeed(seed ^ hashString('water.fft'));
    const t = urlParam('seaT');
    this.frozenT = t !== null && Number.isFinite(Number(t)) ? Number(t) : null;
    for (const [name, rt] of Object.entries(this.sim.targetsByName())) registerSeaTarget(name, rt);
    this.state = { windMps: WIND_V1.speedMps, windDirDeg: WIND_V1.dirDeg, bakes: 0, updates: 0, ms: 0 };
  }
  get slope(): THREE.Texture[] { return this.sim.slope; }
  get displacement(): THREE.Texture[] { return this.sim.displacement; }
  update(dt: number): void {
    if (this.frozenT !== null) { this.sim.time = this.frozenT; dt = 0; }
    // X10SEA_R3 R1: this path ignored `fft.framesPerUpdate`, so every WebGPU frame paid
    // the whole pipeline - 1 evolve + 16 FFT + 4 assemble = 21 fullscreen renders, each
    // its own render pass. Measured on the 3060 at the coast cam: the sea's update was
    // 7.9 ms of the frame's main thread. Skipped frames still advance sim TIME (dt is
    // scaled), so the sea flows at one second per second; only the spectrum is one
    // update older.
    const stepDt = this.gate.take(dt);
    if (stepDt === null) return;
    const t0 = performance.now();
    if (this.sim.dirty) this.state.bakes++;
    this.sim.update(stepDt);
    this.state.ms += (performance.now() - t0 - this.state.ms) * 0.1;
    this.state.updates++;
  }
  dispose(): void { this.sim.dispose(); }
}

export function createOceanSim(renderer: THREE.WebGLRenderer | WebGPURenderer,
  seed: number, backend: 'webgl' | 'webgpu' = 'webgl'): OceanSimHandle {
  return backend === 'webgpu'
    ? new OceanSimTslSystem(renderer as WebGPURenderer, seed)
    : new OceanSimSystem(renderer as THREE.WebGLRenderer, seed);
}
