/* cellStream.test.ts - the stream must put its draws INTO the scene graph.
 *
 * Why this file exists: V1a refactored the rock stream out of scatterSystem.ts into
 * this shared engine, and the refactor dropped the `group.add(mesh)` the old code
 * did. Every bucket still got its records, its instanceCount and visible=true, and
 * `renderer.info` still counted the draw - but `mesh.parent` was null, so three.js
 * never drew a rock or a shrub. Nothing in the shot report said so (calls/triangles
 * go up either way), which is why it stayed hidden for a whole task. Trees (V1b)
 * reuse this engine, so the membership rule is pinned here.
 *
 * What it checks, and only this:
 *  1. the stream's named group is a child of the scene;
 *  2. every bucket mesh - mesh LOD and card LOD - is a child of that group, and
 *     stays there when `ensure` grows the buffer (that path swaps the GEOMETRY on
 *     the same mesh, so the node must not move);
 *  3. a filled bucket is actually visible, and a disabled one is not - without
 *     leaving the graph.
 *
 * How to change safely: if the group is ever nested deeper (a layer per kind), keep
 * the assertion "the bucket's ancestor chain reaches the scene" true and update the
 * expected parent here deliberately, not accidentally. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SCATTER_V1 } from '../../config/scatter';
import type { ScatterKindTuning } from '../../config/scatterKinds';
import type { ScatterSwitches } from '../../config/scatterSwitches';
import { I_BIRTH, INSTANCE_STRIDE, type CellScatter } from '../../world/scatter/scatter';
import {
  createCellStream,
  type BucketDraw,
  type CellStream,
  type CellStreamOptions,
  type StreamStats
} from './cellStream';
import { U } from '../shared/uniforms';

/** One instance per cell at the cell centre: variant 0, mesh LOD, scale 1. The
 * record layout is the shader's (I_SCALE = 9, I_TINT = 10, I_MODEL = 11); the
 * heights stay 0 because nothing here shades, it only packs. */
const onePerCell = {
  generateCell(ix: number, iz: number, out: Float32Array): number {
    out[0] = (ix + 0.5) * 8;
    out[1] = (iz + 0.5) * 8;
    out[9] = 1;
    out[10] = 1;
    out[11] = 0;
    return 1;
  }
} as unknown as CellScatter;

const baseGlobals = (enabled: boolean): ScatterSwitches => ({
  resampleGen: 1,
  enabled,
  testPatchM: 0,
  settleM: 0,
  rebuildDistM: 2,
  rebuildTurnDeg: 20
});

/** The shrub tuning, shrunk so the ring walk is 9 cells instead of 2500. */
function testCfg(overrides: Partial<ScatterKindTuning> = {}): ScatterKindTuning {
  return Object.assign(structuredClone(SCATTER_V1.bush), {
    cellM: 8,
    drawM: 24,
    lodM: 24,
    fadeM: 6,
    maxPerCell: 1,
    maxInstances: 64,
    cellBudgetMs: 200,
    cellsPerFrame: 64,
    crumbCutoffM: 0,
    ...overrides
  }) as ScatterKindTuning;
}

function makeBucketDraw(cap: number): BucketDraw {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3)
  );
  const data = new Float32Array(Math.max(cap, 0) * INSTANCE_STRIDE);
  const ib = new THREE.InstancedInterleavedBuffer(data, INSTANCE_STRIDE);
  geo.setAttribute('aXZ', new THREE.InterleavedBufferAttribute(ib, 2, 0));
  geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, geo, data, ib };
}

interface Harness {
  scene: THREE.Scene;
  stats: StreamStats;
  globals: ScatterSwitches;
  stream: CellStream;
  /** Every draw the stream asked for, including the re-created bigger buffers. */
  buckets: BucketDraw[];
}

function harness(cfg: ScatterKindTuning, enabled = true, crossfadeM = 0): Harness {
  const scene = new THREE.Scene();
  const stats: StreamStats = {
    instances: 0,
    draws: 0,
    cells: 0,
    ms: 0,
    streaming: false,
    nearDone: false
  };
  const g = baseGlobals(enabled);
  const buckets: BucketDraw[] = [];
  const stream = createCellStream({
    name: 'bush',
    scene,
    cfg,
    globals: () => g,
    vegTest: false,
    scatter: () => onePerCell,
    sizes: () => [{ heightM: 1, acrossM: 1 }],
    makeBucket: (_variant, _lod, cap) => {
      const d = makeBucketDraw(cap);
      buckets.push(d);
      return d;
    },
    onRebuild: () => {},
    crossfadeM: () => crossfadeM,
    stats
  });
  return { scene, stats, globals: g, stream, buckets };
}

describe('cellStream scene membership', () => {
  it('adds the group to the scene and every bucket to the group', () => {
    const h = harness(testCfg());
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    const group = h.scene.children[0]!;
    expect(group, 'the stream never added its group').toBeInstanceOf(THREE.Group);
    expect((group as THREE.Group).name).toBe('bush');

    const meshBucket = h.stream.bucket(0, 0);
    expect(meshBucket.mesh.parent, 'bucket mesh is not in the scene graph').toBe(group);
    expect(group.children).toContain(meshBucket.mesh);

    // A record was packed, so this is a draw three.js would submit, not an empty node.
    expect(h.stats.instances).toBeGreaterThan(0);
    expect(h.stats.draws).toBeGreaterThan(0);
    expect(meshBucket.mesh.visible).toBe(true);
  });

  it('keeps the same mesh in the group when a bucket grows', () => {
    const h = harness(testCfg());
    const first = h.stream.bucket(0, 0);
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    // `ensure` asked for a bigger buffer, so a fresh geometry exists...
    expect(h.buckets.length, 'the bucket never grew').toBeGreaterThan(1);
    // ...and the node that was added to the group is still the one being drawn.
    expect(first.mesh.parent).toBe(h.scene.children[0]);
    expect(first.mesh.geometry).toBe(first.geo);
    expect(first.data.length).toBeGreaterThan(0);
  });

  it('draws the card LOD too, from the same group', () => {
    // lodM inside drawM: the outer ring must route to the card bucket.
    const h = harness(testCfg({ lodM: 12 }));
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    const group = h.scene.children[0];
    const card = h.stream.bucket(0, 1);
    expect(card.mesh.parent, 'card bucket mesh is not in the scene graph').toBe(group);
    expect(card.mesh.visible, 'nothing routed to the card LOD').toBe(true);
    expect(h.stats.draws).toBe(2);
  });

  it('draws nothing while the switch is off, without leaving the graph', () => {
    const h = harness(testCfg(), false);
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    const bucket = h.stream.bucket(0, 0);
    expect(h.stats.instances).toBe(0);
    expect(bucket.mesh.visible).toBe(false);
    expect(bucket.mesh.parent).toBe(h.scene.children[0]);
  });
});

/* The walk-through bush pop: the stream rebuilds only every `rebuildDistM`
 * metres and the instance cap shifts as the camera moves, so a cell can become
 * drawable while it is ALREADY close and would appear at full strength in one
 * frame. The CPU half of the fix: every record of a landing cell carries the
 * clock it landed on (scatter.ts `I_BIRTH`), which lib/vegReveal.glsl ramps
 * `keep` from over `uRevealS`. These pin the stamp at both doors; the GLSL
 * ramp is the golden cams' job. */
describe('the arrival reveal stamp', () => {
  it('stamps a synchronously generated near cell with the clock', () => {
    const h = harness(testCfg());
    U.uTime.value = 2.25;
    try {
      h.stream.update(0, 0, 0, -1);
      const b = h.stream.bucket(0, 0);
      expect(b.n, 'the near ring did not fill').toBeGreaterThan(0);
      for (let i = 0; i < b.n; i++)
        expect(b.data[i * INSTANCE_STRIDE + I_BIRTH], 'record missed its stamp').toBe(2.25);
    } finally {
      U.uTime.value = 0;
    }
  });
});

describe('the LOD crossfade band', () => {
  /* A record inside [lodM, lodM + crossfadeM] must reach BOTH draws. The tree mesh
   * and its billboard fade over that band by ordered dither, and a record that
   * exists in only one draw fades alone: against the sky a 0.3-keep billboard is a
   * dot grid, not a fade (measured 10-31 in `veg_grove`, crowns at ~120 m). */
  const cfg = testCfg({ lodM: 12, fadeM: 6 });

  /** Is the instance standing at (x,z) in this draw? The record's first two floats
   * are its world XZ, and x alone is not an id: cells (0,0) and (0,2) both stand at
   * x = 4, and one of them is inside lodM while the other is past the band. */
  const has = (b: BucketDraw, x: number, z: number): boolean => {
    const n = b.geo.instanceCount ?? 0;
    for (let i = 0; i < n; i++) {
      if (b.data[i * INSTANCE_STRIDE] === x && b.data[i * INSTANCE_STRIDE + 1] === z) {
        return true;
      }
    }
    return false;
  };

  it('packs a band record into the mesh draw and the card draw', () => {
    const h = harness(cfg, true, 6);
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    // (ix,iz) = (1,1) stands at (12,12): 16.97 m out, inside the band [12, 18].
    expect(has(h.stream.bucket(0, 0), 12, 12), 'the band record lost its mesh').toBe(true);
    expect(has(h.stream.bucket(0, 1), 12, 12), 'the band record lost its card').toBe(true);
    // A record well inside lodM is still mesh-only, one past the band card-only.
    expect(has(h.stream.bucket(0, 0), 4, 4)).toBe(true);
    expect(has(h.stream.bucket(0, 1), 4, 4)).toBe(false);
    expect(has(h.stream.bucket(0, 0), 20, 4)).toBe(false);
    expect(has(h.stream.bucket(0, 1), 20, 4)).toBe(true);
  });

  it('keeps one draw per record when the kind has no band', () => {
    const h = harness(cfg, true, 0);
    for (let f = 0; f < 4; f++) h.stream.update(0, 0, 0, -1);

    // Same tuning, no crossfade: the record past lodM exists only as a card.
    expect(has(h.stream.bucket(0, 1), 12, 12)).toBe(true);
    expect(has(h.stream.bucket(0, 0), 12, 12), 'a no-band record drew twice').toBe(false);
  });
});

/** CPU1.4: the worker path. The stream must (a) hand misses over exactly once,
 * (b) refuse to call the near ring done while cells are pending - the shot
 * harness converges on `nearDone` - and (c) fall back to local generation when
 * the worker requeues. */
describe('remote generation (CPU1.4)', () => {
  function remoteHarness(cfg: ScatterKindTuning = testCfg({ nearSyncM: 0 })) {
    const scene = new THREE.Scene();
    const stats: StreamStats = {
      instances: 0,
      draws: 0,
      cells: 0,
      ms: 0,
      streaming: false,
      nearDone: false
    };
    let requested: Int32Array | null = null;
    const opts: CellStreamOptions = {
      name: 'bush',
      scene,
      cfg,
      globals: () => baseGlobals(true),
      vegTest: false,
      scatter: () => onePerCell,
      sizes: () => [{ heightM: 1, acrossM: 1 }],
      makeBucket: () => makeBucketDraw(64),
      onRebuild: () => {},
      crossfadeM: () => 0,
      stats,
      remoteGen: (keys) => {
        requested = keys;
      }
    };
    const stream = createCellStream(opts);
    return {
      stats,
      stream,
      takeRequest(): Int32Array | null {
        const r = requested;
        requested = null;
        return r;
      }
    };
  }

  it('a miss goes to the worker once and blocks settling until it lands', () => {
    const h = remoteHarness();
    h.stream.update(0, 0, 0, 1);
    const keys = h.takeRequest();
    expect(keys, 'the stream never asked the worker').not.toBeNull();
    expect(h.stats.nearDone, 'settled while cells were pending').toBe(false);

    h.stream.update(0, 0, 0, 1);
    expect(h.takeRequest(), 'pending cells were requested twice').toBeNull();

    // One record per requested cell (centre coords do not matter for packing).
    const n = keys!.length / 2;
    const data = new Float32Array(n * INSTANCE_STRIDE);
    for (let c = 0; c < n; c++) {
      data[c * INSTANCE_STRIDE + 9] = 1;
      data[c * INSTANCE_STRIDE + 10] = 1;
    }
    const offsets = Uint32Array.from(Array.from({ length: n + 1 }, (_, i) => i));
    h.stream.ingest(keys!, offsets, data);
    h.stream.update(0, 0, 0, 1);
    expect(h.stats.nearDone).toBe(true);
    expect(h.stats.instances).toBe(n);
  });

  it('requeue hands the cells back to local generation', () => {
    const h = remoteHarness();
    h.stream.update(0, 0, 0, 1);
    const keys = h.takeRequest()!;
    h.stream.requeue(keys);
    h.stream.update(0, 0, 0, 1);
    expect(h.takeRequest(), 'requeued cells went to the worker again').toBeNull();
    expect(h.stats.nearDone, 'local fallback did not settle').toBe(true);
  });

  it('caps the worker queue at queueCells cells (backpressure)', () => {
    // The 11-02 flight regression: requests cost nothing, so without a cap the
    // stream asked for every cell every frame, the worker queue grew unbounded
    // and the field trailed the camera. queueCells 4 => at most 4 in flight.
    const h = remoteHarness(testCfg({ cellsPerFrame: 2, nearSyncM: 0, queueCells: 4 }));
    const perFrame: number[] = [];
    for (let f = 0; f < 4; f++) {
      h.stream.update(0, 0, 0, 1);
      const keys = h.takeRequest();
      if (keys) perFrame.push(keys.length / 2);
    }
    expect(perFrame.length, 'no request ever left').toBeGreaterThan(0);
    expect(Math.max(...perFrame), 'the queue cap was ignored').toBeLessThanOrEqual(4);
    expect(h.stats.nearDone, 'settled with most cells still missing').toBe(false);
  });

  it('never queues a cell inside nearSyncM (CPU1: the near ring is synchronous)', () => {
    // cellM 8: (r+0.5)*8 > 12 is ring >= 2, so rings 0-1 (the ground the camera
    // stands in) must be generated on the spot and rings 2+ may go remote.
    const h = remoteHarness(testCfg({ nearSyncM: 12 }));
    h.stream.update(0, 0, 0, 1);
    expect(h.stats.instances, 'the near ring was not filled synchronously').toBeGreaterThan(0);
    const keys = h.takeRequest();
    expect(keys, 'nothing was queued for the far field').not.toBeNull();
    for (let c = 0; c < keys!.length / 2; c++) {
      const r = Math.max(Math.abs(keys![c * 2]!), Math.abs(keys![c * 2 + 1]!));
      expect(r, `ring ${r} is inside nearSyncM and must never be queued`).toBeGreaterThanOrEqual(2);
    }
  });

  it('stamps a worker-landed cell with the landing clock, not the generator zero', () => {
    // The door where the pop happens: the near ring is synchronous and always
    // on time, so a cell that arrives LATE arrives through `ingest`.
    const h = remoteHarness();
    h.stream.update(0, 0, 0, 1);
    const keys = h.takeRequest();
    expect(keys, 'the stream never asked the worker').not.toBeNull();
    const n = keys!.length / 2;
    // The worker's bytes: scale/tint set, birth left at the generator's 0.
    const data = new Float32Array(n * INSTANCE_STRIDE);
    for (let c = 0; c < n; c++) {
      data[c * INSTANCE_STRIDE + 9] = 1;
      data[c * INSTANCE_STRIDE + 10] = 1;
    }
    const offsets = Uint32Array.from(Array.from({ length: n + 1 }, (_, i) => i));
    U.uTime.value = 4.5;
    try {
      h.stream.ingest(keys!, offsets, data);
      h.stream.update(0, 0, 0, 1);
      expect(h.stats.instances).toBe(n);
      const b = h.stream.bucket(0, 0);
      for (let i = 0; i < b.n; i++)
        expect(b.data[i * INSTANCE_STRIDE + I_BIRTH], 'the reply missed its stamp').toBe(4.5);
    } finally {
      U.uTime.value = 0;
    }
  });
});

describe('the budget distance (lod/budgetScale.ts inside the ring walk)', () => {
  /** Pace the camera 3 m back and forth: past `rebuildDistM` (2 m) so every frame
   * re-plans, and symmetric so any change in the drawn set is the RULE, not motion. */
  function pace(h: Harness, frames: number): number[] {
    const out: number[] = [];
    for (let f = 0; f < frames; f++) {
      h.stream.update(f % 2 === 0 ? 0 : 3, 0, 0, -1);
      out.push(h.stats.instances);
    }
    return out;
  }

  it('over the instance cap the reach shrinks and the cap stops firing', () => {
    // 8 m cells, 48 m reach: ~110 cells fit the distance and only 20 fit the cap.
    const h = harness(testCfg({ drawM: 48, maxInstances: 20 }));
    pace(h, 10);
    expect(h.stream.capHits, 'the cap never fired').toBeGreaterThan(0);
    expect(h.stream.scale, 'the reach never answered the cap').toBeLessThan(1);
    pace(h, 60); // 0.97 per plan: the reach finds its level (measured 0.314, 18 cells)
    const hits = h.stream.capHits;
    const tail = pace(h, 60);
    expect(h.stream.capHits - hits, 'the cap still fires after the reach shrank').toBe(0);
    expect(h.stats.instances, 'the plan is over its cap').toBeLessThanOrEqual(20);
    // and it holds there: one drawn set across 60 re-planned frames, no breathing
    expect(new Set(tail).size, `the reach breathes: ${[...new Set(tail)].join(' ')}`).toBe(1);
  });

  it('a camera pacing the far edge keeps the cells it drew (no flip)', () => {
    const h = harness(testCfg({ drawM: 24, maxInstances: 400 })); // the cap is out of the way
    const counts = pace(h, 12);
    // A plain `d <= drawM` test loses the shell between the two discs every other
    // frame; with the one-cell margin the set is the union of both, and stable.
    expect(new Set(counts.slice(4)).size, `the drawn set flipped: ${counts.join(' ')}`).toBe(1);
  });
});
