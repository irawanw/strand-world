/* lodProbe.ts - follow chosen streamed instances (trees, palms, bushes, rocks)
 * along a real walk and record EVERY change of what is drawn for them, and which
 * decider caused it (user report: "mid distance tree change its form 3-5x").
 *
 * What it reads, never writes:
 *   - CPU deciders: which (variant, LOD) bucket holds the instance this frame
 *     (cellPlanner lodBuckets + keepsInstance crumb rule + the instance cap + the
 *     rebuild cadence all end up as "in bucket 0 / 1 / none");
 *   - GPU deciders, recomputed exactly as lib/vegVert.glsl + lib/vegReveal.glsl
 *     do (same uniforms, same integer coin): the far/near cross-fade keep and the
 *     arrival switch, per bucket.
 * Output per tracked instance: a timeline of states like "M" (mesh drawn), "C"
 * (card drawn), "MC" (both), "-" (nothing), each change tagged CPU (bucket
 * membership moved) or GPU (a fade/arrival flipped) with the time and camera
 * distance. A clean LOD system changes each instance at most once on a straight
 * walk (M -> C or C -> M); anything more is a decider fight.
 * VISIBLE rule (the fly gate is noisy): a change counts as
 * VISIBLE only if the instance's gpuKeep was > VISIBLE_KEEP BEFORE or AFTER it
 * (`changeVisible`). A cell that dropped and re-joined while the shader kept it
 * fully off is churn the player never sees, and it must not count toward the
 * gate's max. `visibleChanges` stands beside the raw count; `stats()` reports
 * metres flown so changes can be compared PER 100 m flown, not per 15 s window.
 * Output per stream (streams()): `scale`, the share of `drawM` the instance budget
 * is running at (lod/budgetScale.ts), and `capHits`, the plans the instance cap
 * stopped since boot (0 = the cap never dropped a cell, which is the P1 target), plus
 * `shrinkHits`/`minScale`: how often the budget moved the reach in, and how far - the
 * only counters that show a throttled-then-recovered boot flood.
 * Inputs: systems exposing `lodProbe()`, the camera, U.uTime/uRevealS.
 * Invariants: debug only, reached through __STRAND.lodProbe; costs nothing when
 * not started. Keep vegCoin/vegArrive below in step with the two GLSL files. */
import type * as THREE from 'three';
import { Vector3 } from 'three';
import { FlowerProbe, forbProbeSource } from './flowerProbe';
import { HORIZON_RULE_V1, hzLeaveCpu } from '../lod/horizonRule';
import { leafJumpFlip, tree3dArmed, tree3dFrac } from './lodProbeTree3d';
import { I_BIRTH, INSTANCE_STRIDE } from '../world/scatter/scatter';

/** The bucket fields the probe reads (cellPlanner.Bucket satisfies it). */
export interface LodProbeBucket {
  lod: number;
  n: number;
  data: Float32Array;
  mesh: THREE.Mesh;
  /** the draw this bucket is: instance ceiling, index prefix drawn, index size
   * (the P2a tree3d buckets are drawRange prefixes of one rank order) */
  geo?: { instanceCount: number; drawRange: { start: number; count: number }; index: { count: number } | null };
}

interface Tracked {
  kind: string;
  x: number;
  z: number;
  state: string;
  /** frames sampled / frames with a per-pixel dissolve on this instance */
  frames: number;
  doorFrames: number;
  /** the instance's max gpuKeep on the PREVIOUS sample (0 = nothing was drawn) */
  prevKeep: number;
  changes: { t: number; d: number; from: string; to: string; by: 'CPU' | 'GPU'; v: boolean }[];
  /** `?tree3d=1` only: the drawn leaf fraction of the last sample, its distance,
   * and how many samples FLIPPED form - fell by more than the steepest ramp
   * could explain over the metres flown (`leafJumpFlip`; thinning below that is
   * continuous by design) */
  leafFrac?: number;
  leafD?: number;
  formJumps?: number;
  maxJump?: number;
}
// Imported, never copied: a local 13 here misread every record the day S2g grew it to 14.
const STRIDE = INSTANCE_STRIDE;

function hashU(cx: number, cy: number, a: number, b: number): number {
  let x = (Math.imul(cx >>> 0, a) ^ Math.imul(cy >>> 0, b)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 8) / 16777216;
}
/** lib/vegVert.glsl vegCoin */
const vegCoin = (x: number, z: number): number =>
  hashU(Math.floor(x * 4), Math.floor(z * 4), 0x8da6b343, 0xd8163841);
/** lib/vegReveal.glsl vegArrive's coin */
const arriveCoin = (x: number, z: number): number =>
  hashU(Math.floor(x * 4), Math.floor(z * 4), 0x9e3779b1, 0x85ebca77);

type U2 = { value: { x: number; y: number } };

/** A keep above this draws something the player can see .
 * The keeps gpuKeep can return are 1 (solid), 0.5 (per-pixel door) and 0 (off),
 * so 0.02 separates "off" from every state the frame can show. */
export const VISIBLE_KEEP = 0.02;

/** The visibility rule: a change is VISIBLE iff the instance's GPU keep was
 * > VISIBLE_KEEP in the frame BEFORE it or in the frame of the change. Both
 * sides off = the cell flipped while invisible = churn, not a form change.
 * Pure, so the rule has a unit test apart from the page. */
export function changeVisible(prevKeep: number, nextKeep: number, eps = VISIBLE_KEEP): boolean {
  return Math.max(prevKeep, nextKeep) > eps;
}

const hzArmed = (b: LodProbeBucket): boolean =>
  ((b.mesh.material as THREE.ShaderMaterial).defines ?? {}).HZ_RULE !== undefined;

const t3Armed = (b: LodProbeBucket): boolean => tree3dArmed(b.mesh.material as THREE.ShaderMaterial);

/** The GPU keep of one packed record in one bucket, as the vertex shader computes it. */
/** 1 solid, 0 gone, 0.5 = dissolving PER PIXEL (lib/dither.glsl screen door). */
function gpuKeep(b: LodProbeBucket, o: number, camX: number, camZ: number, time: number, revealS: number): number {
  const u = (b.mesh.material as THREE.ShaderMaterial).uniforms ?? {};
  const x = b.data[o]!;
  const z = b.data[o + 1]!;
  const d = Math.hypot(x - camX, z - camZ);
  const fade = (u.uFade as U2 | undefined)?.value;
  const fadeIn = (u.uFadeIn as U2 | undefined)?.value;
  let keep = 1;
  if (t3Armed(b)) {
    // tree3d (P2a): no coin and no keep band - the far edge is a geometric shrink
    // (tracked as the leaf fraction, not as keep); only the arrival reveal below
    // can still flip this instance off.
    keep = 1;
  } else if (hzArmed(b)) {
    // the horizon rule: the rock keeps its form while it sinks; only fully under is gone
    const band = b.data[o + 11]! < fade!.x ? HORIZON_RULE_V1.crumbBandM : fade!.y;
    keep = hzLeaveCpu(x, z, d, b.data[o + 11]!, band)[0] < 1 ? 1 : 0;
  } else if (fade && !fadeIn) {
    // the rock program (scatter.vert): a continuous ramp, dithered per pixel
    const k = Math.min(1, Math.max(0, (fade.x + fade.y - d) / Math.max(fade.y, 1e-3)));
    keep = k >= 1 ? 1 : k <= 0 ? 0 : 0.5;
  } else if (fade) {
    const far = Math.min(1, Math.max(0, (fade.x + fade.y - d) / Math.max(fade.y, 1e-3)));
    const h = vegCoin(x, z);
    keep = far > h ? 1 : 0;
    if (fadeIn && fadeIn.y > 0) {
      const near = Math.min(1, Math.max(0, (d - fadeIn.x) / fadeIn.y));
      keep *= near >= 1 - h ? 1 : 0;
    }
  }
  if (revealS > 0) {
    const birth = b.data[o + I_BIRTH]!;
    const t = Math.min(1, Math.max(0, (time - birth) / revealS));
    const r = t * t * (3 - 2 * t);
    if (r < 1 && !(r > arriveCoin(x, z))) keep = 0;
  }
  return keep;
}

/** One stream as the probe sees it: its draws plus the two stream-level decisions
 * (how far it reaches this frame, and whether its instance cap ever fired). */
export interface LodProbeStream {
  kind: string;
  buckets: readonly (LodProbeBucket | undefined)[];
  scale?: number;
  capHits?: number;
  shrinkHits?: number;
  minScale?: number;
  /** Cells in the reach's history band (lod/budgetScale.ts `memCells`). */
  memCells?: number;
}

export class LodProbe {
  private tracked: Tracked[] = [];
  private t0 = 0;
  private lastCam: { x: number; z: number } | null = null;
  private metres = 0;
  private samples = 0;

  constructor(
    private readonly sources: () => LodProbeStream[],
    private readonly camera: THREE.PerspectiveCamera,
    private readonly clock: () => { time: number; revealS: number }
  ) {}

  /** Pick up to `perKind` drawn instances per kind between `minM` and `maxM`
   * in front of the camera (spread by distance), and start recording. */
  start(perKind = 12, minM = 30, maxM = 600): number {
    this.tracked = [];
    this.t0 = performance.now();
    this.lastCam = { x: this.camera.position.x, z: this.camera.position.z };
    this.metres = 0;
    this.samples = 0;
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    const dir = this.camera.getWorldDirection(new Vector3());
    const fl = Math.hypot(dir.x, dir.z) || 1;
    const fx = dir.x / fl;
    const fz = dir.z / fl;
    for (const src of this.sources()) {
      const cand: { x: number; z: number; d: number }[] = [];
      for (const b of src.buckets) {
        if (!b) continue;
        for (let i = 0; i < b.n; i++) {
          const o = i * STRIDE;
          const dx = b.data[o]! - cx;
          const dz = b.data[o + 1]! - cz;
          const d = Math.hypot(dx, dz);
          if (d < minM || d > maxM || (dx * fx + dz * fz) / d < 0.7) continue;
          cand.push({ x: b.data[o]!, z: b.data[o + 1]!, d });
        }
      }
      cand.sort((a, b) => a.d - b.d);
      const step = Math.max(1, Math.floor(cand.length / perKind));
      for (let i = 0; i < cand.length && this.tracked.filter((t) => t.kind === src.kind).length < perKind; i += step) {
        const c = cand[i]!;
        if (this.tracked.some((t) => t.x === c.x && t.z === c.z)) continue;
        this.tracked.push({ kind: src.kind, x: c.x, z: c.z, state: '', frames: 0, doorFrames: 0, prevKeep: 0, changes: [] });
      }
    }
    this.sample();
    return this.tracked.length;
  }

  /** One frame: the drawn state of every tracked instance; log changes. */
  sample(): void {
    if (this.tracked.length === 0) return;
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    // metres flown: the camera's own path length between samples (XZ, the plane
    // the streams are planned on), so change counts divide by distance, not time
    if (this.lastCam) this.metres += Math.hypot(camX - this.lastCam.x, camZ - this.lastCam.z);
    this.lastCam = { x: camX, z: camZ };
    this.samples++;
    const { time, revealS } = this.clock();
    const bySrc = new Map(this.sources().map((s) => [s.kind, s.buckets]));
    const CHARS = ['M', 'C', 'F'];
    const MEM = ['m', 'c', 'f'];
    for (const tr of this.tracked) {
      let door = false, keepMax = 0, frac: number | undefined;
      const drawSet = new Set<number>();
      const inSet = new Set<number>();
      for (const b of bySrc.get(tr.kind) ?? []) {
        if (!b) continue;
        for (let i = 0; i < b.n; i++) {
          const o = i * STRIDE;
          if (b.data[o] !== tr.x || b.data[o + 1] !== tr.z) continue;
          const k = gpuKeep(b, o, camX, camZ, time, revealS);
          if (k > keepMax) keepMax = k;
          door ||= k === 0.5;
          inSet.add(b.lod);
          if (k > 0) drawSet.add(b.lod);
          if (t3Armed(b)) {
            // the union of the buckets IS the drawn crown: the farther bucket's
            // leaf set is a prefix subset, so the fraction is the MAX over them
            const g = tree3dFrac(b.mesh.material as THREE.ShaderMaterial, tr.x, tr.z, camX, camZ);
            if (frac === undefined || g > frac) frac = g;
          }
        }
      }
      const state = ([...drawSet].sort().map((l) => CHARS[l] ?? '?').join('') || '-') + (door ? 'd' : '');
      if (door) tr.doorFrames++;
      tr.frames++;
      const member = [...inSet].sort().map((l) => MEM[l] ?? '?').join('');
      const key = `${state}|${member}`;
      if (tr.state && key !== tr.state) {
        const [prevDrawn, prevMember] = tr.state.split('|');
        tr.changes.push({
          t: +((performance.now() - this.t0) / 1000).toFixed(2),
          d: +Math.hypot(tr.x - camX, tr.z - camZ).toFixed(1),
          from: prevDrawn!,
          to: state,
          by: prevMember !== member ? 'CPU' : 'GPU',
          // visible iff the shader kept it before OR after the flip (changeVisible)
          v: changeVisible(tr.prevKeep, keepMax)
        });
      }
      if (frac !== undefined) {
        const dNow = Math.hypot(tr.x - camX, tr.z - camZ);
        if (tr.leafFrac !== undefined && leafJumpFlip(Math.abs(frac - tr.leafFrac), dNow - (tr.leafD ?? dNow))) {
          tr.formJumps = (tr.formJumps ?? 0) + 1;
        }
        const jump = Math.abs(frac - (tr.leafFrac ?? frac));
        tr.maxJump = Math.max(tr.maxJump ?? 0, +jump.toFixed(4));
        tr.leafFrac = frac;
        tr.leafD = dNow;
      }
      tr.state = key;
      tr.prevKeep = keepMax;
    }
  }

  /** Per instance: the change list. `rawChanges` = every logged flip (today's
   * gate number); `visibleChanges` = the flips that passed `changeVisible`.
   * `?tree3d=1` also reports `formJumps`/`maxJump`: samples where the drawn leaf
   * fraction fell by more than 0.02 in one frame - the FORM metric for a path
   * whose bucket moves (M->C->F) are prefix drawRange changes of the SAME
   * geometry, and continuous thinning is the mechanism, not a form change. */
  report(): {
    kind: string; x: number; z: number; drawnChanges: number; rawChanges: number;
    visibleChanges: number; doorShare: number; changes: Tracked['changes'];
    formJumps?: number; maxJump?: number;
  }[] {
    return this.tracked.map((t) => ({
      kind: t.kind,
      x: +t.x.toFixed(1),
      z: +t.z.toFixed(1),
      doorShare: +(t.doorFrames / Math.max(1, t.frames)).toFixed(3),
      drawnChanges: t.changes.filter((c) => c.from !== c.to).length,
      rawChanges: t.changes.length,
      visibleChanges: t.changes.filter((c) => c.v).length,
      changes: t.changes,
      ...(t.formJumps !== undefined ? { formJumps: t.formJumps ?? 0, maxJump: t.maxJump ?? 0 } : {})
    }));
  }

  /** Run totals at the moment of the call: metres flown by the camera since
   * start() (XZ path length), seconds and samples - the denominator that turns
   * "changes per 15 s" into "changes per 100 m flown". */
  stats(): { metresFlown: number; seconds: number; samples: number } {
    return {
      metresFlown: +this.metres.toFixed(1),
      seconds: +((performance.now() - this.t0) / 1000).toFixed(2),
      samples: this.samples
    };
  }

  /** Per stream, at the moment of the call (so the END of a recorded run): the two
   * stream-level numbers a per-instance timeline cannot explain - `scale`, the
   * share of `drawM` the instance budget is running at (lod/budgetScale.ts), and
   * `capHits`, how many plans the instance cap stopped since boot (target 0). */
  streams(): {
    kind: string; scale: number; capHits: number; shrinkHits: number; minScale: number; memCells: number;
    /** per bucket that exists: packed records, drawn instances, index tris per
     * instance (the drawRange for the tree3d prefix buckets) */
    buckets: { lod: number; packed: number; drawn: number; trisPerInst: number }[];
  }[] {
    return this.sources().map((s) => ({
      kind: s.kind,
      scale: +(s.scale ?? 1).toFixed(4),
      capHits: s.capHits ?? 0,
      shrinkHits: s.shrinkHits ?? 0,
      minScale: +(s.minScale ?? 1).toFixed(4),
      memCells: s.memCells ?? 0,
      buckets: s.buckets.filter((b): b is LodProbeBucket => !!b).map((b) => {
        const dr = b.geo?.drawRange;
        const idxCount = b.geo?.index?.count ?? 0;
        const tris = dr && dr.count > 0 ? Math.min(dr.count, idxCount || dr.count) : idxCount;
        return {
          lod: b.lod,
          packed: b.n,
          drawn: b.geo?.instanceCount ?? 0,
          trisPerInst: Math.round(tris / 3)
        };
      })
    }));
  }

  stop(): void {
    this.tracked = [];
  }
}

/** `window.__LODPROBE`: start(perKind, minM, maxM) / report() / streams() / stop(). It
 * samples itself on requestAnimationFrame while started, so the app loop is untouched. */
export function installLodProbe(
  systems: readonly { name?: string; lodProbe?(): LodProbeStream }[],
  camera: THREE.PerspectiveCamera,
  clock: () => { time: number; revealS: number }
): void {
  const probe = new LodProbe(
    () => systems.map((s) => s.lodProbe?.()).filter((p): p is LodProbeStream => !!p),
    camera,
    clock
  );
  const flowers = new FlowerProbe(forbProbeSource(systems), camera);
  let on = false;
  const tick = (): void => {
    if (!on) return;
    probe.sample();
    flowers.sample();
    requestAnimationFrame(tick);
  };
  const run = (): void => {
    if (!on) { on = true; requestAnimationFrame(tick); }
  };
  (window as unknown as Record<string, unknown>).__LODPROBE = {
    start: (perKind?: number, minM?: number, maxM?: number) => {
      const n = probe.start(perKind, minM, maxM);
      run();
      return n;
    },
    /** flowers: up to n stems between minM and maxM ahead (defaults 24, 2, 40) */
    startFlowers: (n?: number, minM?: number, maxM?: number, cone?: number) => {
      const k = flowers.start(n, minM, maxM, cone);
      run();
      return k;
    },
    report: () => probe.report(),
    reportFlowers: () => flowers.report(),
    /** run totals: { metresFlown, seconds, samples } - divide change counts by
     * metresFlown/100 for the distance-normalised number */
    stats: () => probe.stats(),
    /** per stream: { kind, scale, capHits } - the reach the budget runs at and the
     * instance-cap hits since boot (0 = the cap never dropped a cell) */
    streams: () => probe.streams(),
    stop: () => { on = false; probe.stop(); flowers.stop(); }
  };
}
