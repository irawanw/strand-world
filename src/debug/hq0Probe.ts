/* hq0Probe.ts — HQ0 measurement-only hooks, active ONLY under `?bench=1`.
 * Purpose: price the 4 fps gap. GPU ms comes from webgpuFrameTimer (timestamp
 * queries); this module adds the OTHER two clocks - CPU ms per update/render and
 * the browser's rAF cadence - plus a long-task count and a scene memory census.
 * Inputs: performance.now() at the App's update/render boundaries, a
 * PerformanceObserver('longtask'), and the three.js scene graph.
 * Outputs: raw sample arrays + a byte census, read by __STRAND.hq0Cpu()/hq0Mem()
 * from the 3060 in-page A/B probe. NO behaviour, look or timing change when off.
 * Invariants: nothing here runs unless start() was called (bench only); arrays are
 * bounded to 4096 samples so a long probe cannot grow without limit; texture bytes
 * are counted once per image (uuid dedup), with a 4/3 mip factor.
 * How to change safely: add a clock at its App call site, never replace a render
 * call or a uniform. This is a probe, not a system - it is not in systems.ts. */
import type * as THREE from 'three';

const MAX = 4096;
const push = (a: number[], v: number): void => { if (a.length < MAX) a.push(v); };

export interface Hq0CpuReport {
  update: number[];
  render: number[];
  raf: number[];
  longTasks: number;
  frames: number;
}

class Hq0Probe {
  readonly update: number[] = [];
  readonly render: number[] = [];
  readonly raf: number[] = [];
  longTasks = 0;
  /** R3d: fixed steps and per-system segment sums for EVERY frame (bench only). */
  readonly frameSteps: number[] = [];
  readonly frameSegments: Array<Record<string, number>> = [];
  private observer: PerformanceObserver | null = null;
  active = false;

  start(): void {
    if (this.active) return;
    this.active = true;
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        this.observer = new PerformanceObserver((list) => {
          this.longTasks += list.getEntries().length;
        });
        this.observer.observe({ type: 'longtask', buffered: false });
      } catch {
        // A browser without the longtask buffered type still gets CPU/raf clocks.
        this.observer = null;
      }
    }
  }

  stop(): void {
    this.active = false;
    this.observer?.disconnect();
    this.observer = null;
  }

  recordUpdate(ms: number): void { if (this.active) push(this.update, ms); }
  recordRender(renderMs: number, rafMs: number): void {
    if (!this.active) return;
    push(this.render, renderMs);
    if (rafMs > 0) push(this.raf, rafMs);
  }

  recordFrame(steps: number, segments: Record<string, number>): void {
    if (!this.active) return;
    push(this.frameSteps, steps);
    if (this.frameSegments.length < MAX) this.frameSegments.push(segments);
  }

  profileReport(): { steps: number[]; segments: Array<Record<string, number>> } {
    return { steps: [...this.frameSteps], segments: this.frameSegments.map((s) => ({ ...s })) };
  }

  reset(): void {
    this.update.length = 0;
    this.render.length = 0;
    this.raf.length = 0;
    this.frameSteps.length = 0;
    this.frameSegments.length = 0;
    this.longTasks = 0;
  }

  report(): Hq0CpuReport {
    return {
      update: [...this.update],
      render: [...this.render],
      raf: [...this.raf],
      longTasks: this.longTasks,
      frames: this.render.length
    };
  }
}

export const hq0Probe = new Hq0Probe();

/** Sum every geometry attribute + index byteLength on the scene's meshes, and the
 *  byte size of each distinct texture image (w*h*4*4/3 for mips). Crown chunk
 *  geometries (geo.name 'oak_fN_crown_M') are reported separately: the Q1 hero
 *  crown is 30k leaves per chunk and the plan asks for its bytes vs the 12 GB card. */
export function memReport(scene: THREE.Scene): Record<string, unknown> {
  const seenGeo = new Set<string>();
  const seenArr = new Set<ArrayBufferView>();
  const seenTex = new Set<string>();
  let geomBytes = 0;
  let indexBytes = 0;
  let attribBytes = 0;
  let texBytes = 0;
  let meshes = 0;
  const crownChunks: Array<{ name: string; bytes: number; instances: number }> = [];

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const geo = mesh.geometry;
    if (geo === undefined || geo === null) return;
    meshes++;
    if (!seenGeo.has(geo.uuid)) {
      seenGeo.add(geo.uuid);
      let bytes = 0;
      // packVertexBuffers makes aXZ/aCuts/aRotTilt/... views onto ONE
      // InterleavedBuffer: count each underlying array once, not once per view.
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.attributes[name];
        if (a === undefined || seenArr.has(a.array)) continue;
        seenArr.add(a.array);
        bytes += a.array.byteLength;
        attribBytes += a.array.byteLength;
      }
      if (geo.index !== null && !seenArr.has(geo.index.array)) {
        seenArr.add(geo.index.array);
        bytes += geo.index.array.byteLength;
        indexBytes += geo.index.array.byteLength;
      }
      geomBytes += bytes;
      if (geo.name.includes('_crown')) {
        const inst = geo as THREE.InstancedBufferGeometry;
        crownChunks.push({ name: geo.name, bytes, instances: inst.instanceCount ?? 0 });
      }
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m === null || m === undefined) continue;
      for (const key of Object.keys(m)) {
        const v = (m as unknown as Record<string, unknown>)[key];
        if (v === null || typeof v !== 'object') continue;
        const tex = v as { isTexture?: boolean; uuid?: string; image?: { width?: number; height?: number } };
        if (tex.isTexture !== true || tex.uuid === undefined || seenTex.has(tex.uuid)) continue;
        seenTex.add(tex.uuid);
        const w = tex.image?.width ?? 0;
        const h = tex.image?.height ?? 0;
        if (w > 0 && h > 0) texBytes += Math.round(w * h * 4 * (4 / 3));
      }
    }
  });

  return {
    meshes,
    geometries: seenGeo.size,
    textures: seenTex.size,
    attribBytes,
    indexBytes,
    geomBytes,
    texBytes,
    totalBytes: geomBytes + texBytes,
    totalMB: +((geomBytes + texBytes) / 1048576).toFixed(1),
    cardGB: 12,
    crownChunks
  };
}
