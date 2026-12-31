/* sotmLines.ts - the OAK3 self-organizing tree as lines (the OAK3 picture).
 *
 * `?sc=lines&gen=sotm` replaces the lab's SC skeleton with the new model run through
 * grow.ts: the row from src/config/trees/, the planted whip, and every year to
 * `?y=<year>` (default: the row's full age), drawn as one line per internode coloured by
 * branch order. Lines are the honest view for a skeleton model: order counts, insertion
 * angles, the open interior shedding leaves behind, the silhouette - nothing a tube or a
 * leaf can hide. `__LAB.info()` carries the step-2 stats (metamers, build ms, limbs at
 * 0.35 trunk radius, widest row, W/H, max internode) so a shot report IS the measurement.
 *
 * LAB ONLY: like scLines.ts, nothing in src/render/scatter imports this, so no game pixel
 * can move. Invariants: growTo is the only model call (the lab never hand-runs stages);
 * the seed comes from `?seed=` (default constant), never Math.random; build ms is timed
 * HERE - tree/ code reads no clock. */
import * as THREE from 'three';
import { SOTM_ROW_V1 } from '../../config/trees/heroRow';
import { growTo } from '../../render/veg/tree/grow';
import { segTint, writeSeg } from './lineSegs';
import type { SCStage } from './scLines';

const SEED = 4242;

/** One line per internode, amber trunk fading to green twigs (the shared SC line tint). */

/** Where the trunk axis stands at chest height (the cameras aim there, not at x=z=0). */
function trunkChest(sk: { m: { order: number; p0: [number, number, number]; p1: [number, number, number] }[] }): [number, number, number] {
  for (const mm of sk.m) {
    if (mm.order !== 0) continue;
    const [y0, y1] = [mm.p0[1], mm.p1[1]];
    if (y0 <= 1.4 && 1.4 <= y1) {
      const t = y1 > y0 ? (1.4 - y0) / (y1 - y0) : 0;
      return [mm.p0[0] + (mm.p1[0] - mm.p0[0]) * t, 1.4, mm.p0[2] + (mm.p1[2] - mm.p0[2]) * t];
    }
  }
  const last = sk.m[sk.m.length - 1]!;
  return [last.p1[0], Math.min(1.4, last.p1[1]), last.p1[2]];
}

/** The outermost twig of the widest row: the leaf camera's target on a leafless skeleton. */
function outerTwig(sk: { m: { p1: [number, number, number] }[] }, heightM: number): [number, number, number] {
  let best: [number, number, number] = [0, heightM * 0.5, 0];
  let bestR = -1;
  for (const mm of sk.m) {
    const r = Math.hypot(mm.p1[0], mm.p1[2]);
    const inBand = mm.p1[1] > heightM * 0.35 && mm.p1[1] < heightM * 0.75;
    if (inBand && r > bestR) { bestR = r; best = mm.p1; }
  }
  return [best[0], best[1], best[2]];
}

/** Grow the row to `?y=` (default full age) and hang the lines; returns the lab stage. */
export function stageSotm(scene: THREE.Scene, sinkY: number, q: URLSearchParams): SCStage {
  const row = SOTM_ROW_V1;
  const years = Math.max(1, Math.min(row.years, Number(q.get('y') ?? row.years) || row.years));
  const seed = Number(q.get('seed') ?? SEED) || SEED;
  // OAK3-2b: a sweep can shoot every arm from ONE build with ?mk= (markersFull) / ?pr=
  // (perceptR); the committed row is the default so the chosen tree needs no query.
  const arm = {
    ...row,
    markersFull: Number(q.get('mk')) > 0 ? Number(q.get('mk')) : row.markersFull,
    perceptR: Number(q.get('pr')) > 0 ? Number(q.get('pr')) : row.perceptR,
  };
  arm.maxTries = Math.max(row.maxTries, arm.markersFull * 6);
  const t0 = performance.now();
  const { sk, radii, stats } = growTo(arm, seed, years);
  const buildMs = performance.now() - t0;

  const n = sk.m.length;
  // ?minR=0.03: only wood at least that thick (the SC2 gate view - trunk + limbs, no twig
  // tangle), coloured by radius: amber at the trunk's r, green at a twig's.
  const minR = Number(q.get('minR')) > 0 ? Number(q.get('minR')) : 0;
  const trunkR = radii.r[0] ?? 0.02;
  const pos = new Float32Array(n * 6);
  const col = new Float32Array(n * 6);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const r = radii.r[i] ?? 0;
    if (r < minR) continue;
    const t = minR > 0 ? 1 - Math.min(1, r / trunkR) : Math.min(1, mm.order / 3);
    w = writeSeg(pos, col, w, mm.p0, mm.p1, segTint(t));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, w), 3));
  g.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, w), 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
  lines.frustumCulled = false;
  // NOT -sink: sink buries the HERO tree's flare; this skeleton's root sits on nominal ground.
  scene.add(lines);

  const chest = trunkChest(sk);
  const leaf = outerTwig(sk, stats.heightM);
  return {
    // the lab subtracts its own sink from `leaf` to aim; the skeleton is unsunk, so + sinkY.
    pose: { trunkR: radii.r[0] ?? 0.02, cx: chest[0], cz: chest[2], leaf: [leaf[0], leaf[1] + sinkY, leaf[2]] },
    stats: null,
    tubes: null,
    bark: null,
    hideTree: true, // the ez-tree would swallow the skeleton
    sotm: { ...stats, buildMs },
  };
}
