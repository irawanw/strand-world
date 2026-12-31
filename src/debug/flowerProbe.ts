/* flowerProbe.ts - follow chosen flower stems along a real walk and record every
 * change of what is drawn for them, and which decider caused it (the flower half of
 * debug/lodProbe.ts; plan docs/SCALE_ARCHITECTURE.md P0, check A4).
 *
 * What it reads, never writes:
 *   - CPU decider: is the stem in the forb instance buffer (index < drawn)? The
 *     cell window, bake budget, eviction and the instance cap all end up here.
 *   - GPU deciders, recomputed as the shaders do (same uniforms):
 *       grow = (1 - smoothstep(uFarFade.x, uFarFade.y, d)) * uAglFade  (forb.vert.glsl)
 *       head hand-off meshKeep = (1 - smoothstep(from, to, d)) * active (forb.frag.glsl,
 *       uNearDand / uNearHead / uNearYarrow / uNearPoppy for species 0 / 1 / 2 / 3).
 * State per stem: size '-' (not drawn or grow < 0.05), 's' (shrunk), 'F' (full) and
 * head 'c' (card), 'x' (card and 3D head dissolving per pixel), 'm' (3D head).
 * A POP is a buffer-membership change while the plant is drawn at grow >= 0.2 - it
 * appears or vanishes at visible size. A head change is a form change. A clean system
 * shows no pops and at most one form change per stem on a straight walk.
 * Inputs: a source exposing the forb buffer + material uniforms, the camera.
 * Invariants: debug only (reached through __LODPROBE); costs nothing until started. */
import * as THREE from 'three';
import { smoothstep } from '../core/math';
import { hzLeaveCpu, hzOn } from '../lod/horizonRule';

type V3 = { x: number; y: number; z: number };
type V2 = { x: number; y: number };

/** What ForbSystem.flowerProbe() hands over (read-only views). */
export interface FlowerProbeSource {
  xz: Float32Array;
  seed: Float32Array;
  drawn: number;
  farFade: V2;
  aglFade: number;
  /** hand-off (active, fromM, toM) per species id 0..3 */
  handoff: readonly (V3 | undefined)[];
  /** the horizon-rule POC is armed: plants sink instead of shrinking */
  hz?: boolean;
  /** the stem being evaluated (the sink start is its own coin) */
  x?: number;
  z?: number;
}

interface Tracked {
  x: number;
  z: number;
  species: number;
  state: string;
  lastD: number;
  pops: number;
  forms: number;
  changes: { t: number; d: number; from: string; to: string; by: 'CPU' | 'GPU'; pop: boolean }[];
}

/** The drawn state of one stem: size tag + head tag, and its grow. */
export function flowerState(
  inBuffer: boolean, d: number, species: number, src: FlowerProbeSource
): { state: string; grow: number } {
  // `?hz=1`: no shrink - the plant sinks over the band (lod/horizonRule.ts); 'gone' once under
  const grow = !inBuffer ? 0
    : src.hz ? (hzLeaveCpu(src.x ?? 0, src.z ?? 0, d, src.farFade.y, src.farFade.y - src.farFade.x)[0] < 1 ? src.aglFade : 0)
    : (1 - smoothstep(src.farFade.x, src.farFade.y, d)) * src.aglFade;
  const size = grow < 0.05 ? '-' : grow < 0.95 ? 's' : 'F';
  if (size === '-') return { state: '-', grow };
  const h = src.handoff[species];
  const keep = h && h.x > 0 ? (1 - smoothstep(h.y, h.z, d)) * h.x : 0;
  const head = keep <= 0.02 ? 'c' : keep >= 0.98 ? 'm' : 'x';
  return { state: size + head, grow };
}

export class FlowerProbe {
  private tracked: Tracked[] = [];
  private t0 = 0;
  private readonly fwd = new THREE.Vector3();

  constructor(
    private readonly source: () => FlowerProbeSource | null,
    private readonly camera: THREE.PerspectiveCamera
  ) {}

  /** Pick up to `n` stems in the buffer between minM and maxM within the view cone
   * (cos of the angle off the camera's facing >= `cone`; -1 = all around), spread by
   * distance, and start recording. */
  start(n = 24, minM = 2, maxM = 40, cone = 0.8): number {
    this.tracked = [];
    this.t0 = performance.now();
    const src = this.source();
    if (!src) return 0;
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    this.camera.getWorldDirection(this.fwd);
    const fl = Math.hypot(this.fwd.x, this.fwd.z) || 1;
    const cand: { x: number; z: number; d: number; sp: number }[] = [];
    for (let i = 0; i < src.drawn; i++) {
      const x = src.xz[i * 2]!;
      const z = src.xz[i * 2 + 1]!;
      const d = Math.hypot(x - cx, z - cz);
      if (d < minM || d > maxM || ((x - cx) * this.fwd.x + (z - cz) * this.fwd.z) / (d * fl) < cone) continue;
      cand.push({ x, z, d, sp: Math.floor(src.seed[i]!) });
    }
    cand.sort((a, b) => a.d - b.d);
    const step = Math.max(1, Math.floor(cand.length / n));
    for (let i = 0; i < cand.length && this.tracked.length < n; i += step) {
      const c = cand[i]!;
      this.tracked.push({ x: c.x, z: c.z, species: c.sp, state: '', lastD: c.d, pops: 0, forms: 0, changes: [] });
    }
    this.sample();
    return this.tracked.length;
  }

  /** One frame: the drawn state of every tracked stem; log changes. */
  sample(): void {
    const src = this.source();
    if (!src || this.tracked.length === 0) return;
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    const inBuf = new Set<string>();
    for (let i = 0; i < src.drawn; i++) inBuf.add(`${src.xz[i * 2]},${src.xz[i * 2 + 1]}`);
    for (const tr of this.tracked) {
      const member = inBuf.has(`${tr.x},${tr.z}`);
      const d = Math.hypot(tr.x - cx, tr.z - cz);
      const at = { ...src, x: tr.x, z: tr.z };
      const { state } = flowerState(member, d, tr.species, at);
      // the grow this plant would have if it were in the buffer: a pop is a membership
      // change at a size the eye can see
      const wouldGrow = flowerState(true, d, tr.species, at).grow;
      const key = `${state}|${member ? 1 : 0}`;
      if (tr.state && key !== tr.state) {
        const [prev, prevMember] = tr.state.split('|');
        const cpu = prevMember !== (member ? '1' : '0');
        const pop = cpu && wouldGrow >= 0.2;
        if (pop) tr.pops++;
        if (!cpu && prev!.slice(-1) !== state.slice(-1)) tr.forms++;
        tr.changes.push({
          t: +((performance.now() - this.t0) / 1000).toFixed(2),
          d: +d.toFixed(1),
          from: prev!,
          to: state,
          by: cpu ? 'CPU' : 'GPU',
          pop
        });
      }
      tr.state = key;
      tr.lastD = d;
    }
  }

  report(): {
    kind: string; x: number; z: number; species: number; last: string; lastD: number;
    pops: number; forms: number; changes: Tracked['changes'];
  }[] {
    return this.tracked.map((t) => ({
      kind: 'flower', x: +t.x.toFixed(2), z: +t.z.toFixed(2), species: t.species,
      last: t.state, lastD: +t.lastD.toFixed(1),
      pops: t.pops, forms: t.forms, changes: t.changes
    }));
  }

  stop(): void {
    this.tracked = [];
  }
}

/** The probe source for the 'forb' system (its public `instances` + `uniforms`), or
 * null when the page has no flower field. */
export function forbProbeSource(
  systems: readonly { name?: string }[]
): () => FlowerProbeSource | null {
  type Forb = {
    name: string;
    instances: { xz: Float32Array; seed: Float32Array; drawn: number };
    uniforms: Record<string, { value: unknown }>;
  };
  const forb = systems.find((s) => s.name === 'forb') as Forb | undefined;
  if (!forb) return () => null;
  return () => {
    const u = forb.uniforms;
    const inst = forb.instances;
    return {
      xz: inst.xz,
      seed: inst.seed,
      drawn: inst.drawn,
      farFade: u.uFarFade!.value as V2,
      aglFade: u.uAglFade!.value as number,
      hz: hzOn(),
      handoff: ['uNearDand', 'uNearHead', 'uNearYarrow', 'uNearPoppy'].map((k) => u[k]?.value as V3 | undefined)
    };
  };
}
