/* seaOcclusion.ts - proof that NO sea pixel survived the depth test.
 *
 * Purpose: the water mesh is a camera-centred plane with the heaviest fragment
 *   shader in the project. The CPU cull (`worldDepth.hasWaterNear`) already
 *   turns it off far from water, but near water, behind a hill, it still drew
 *   every frame - depth-rejected UNDER the ground, shading thrown away - and
 *   the sim/caustics kept running for it. This answers "did any fragment of
 *   the mesh pass the depth test last frame?" with a WebGL2 occlusion query
 *   wrapped around the mesh's MAIN-PASS draw (three's onBeforeRender hook),
 *   read ONE FRAME LATE: a query is polled only after at least `LATENCY`
 *   frames, when the GPU has long finished it, so nothing ever blocks.
 * Invariants:
 *   - the verdict is CONSERVATIVE: `visible()` returns false only when a
 *     completed query proved 0 samples passed. Unknown, pending, un-armed or
 *     unsupported all mean visible, so a shot with the sea on screen cannot
 *     change;
 *   - NO STUCK-HIDDEN VERDICT (11-06 repro: at grass, look down then back up
 *     left the sea hidden forever): a hidden mesh draws no query, so a
 *     proven-hidden verdict can never refresh itself. The verdict belongs to
 *     the view that proved it - the owner (waterSurface.step) re-arms via
 *     `reset()` as soon as that view is stale (`staleVerdict`: turned past
 *     `recheckDeg`, moved past `recheckM`, or older than `recheckS`), so the
 *     sea draws again within one frame of any real view change;
 *   - only the ARMED draw is queried: the owner arms once per frame (its
 *     `render()`, which runs after the sea's offscreen passes), the hook
 *     consumes the arm on the next draw of this mesh, and `reset()` re-arms
 *     the verdict when the camera re-enters water range - so an offscreen
 *     pass that happens to draw the mesh can only waste a query, never
 *     blank the sea;
 *   - queries of other targets (the EXT timer queries) are independent;
 *     begin/end pairs are balanced within one draw.
 * How to change safely: WebGL2's getQueryParameter(RESULT) BLOCKS until the
 *   result is ready - only ever read a query after RESULT_AVAILABLE says so,
 *   and only one per frame, or the frame stalls. Do not switch to
 *   ANY_SAMPLES_PASSED_CONSERVATIVE: its false negatives would blank the sea. */
import * as THREE from 'three';

/** The backend-neutral handle `waterSurface` uses. Both the WebGL2 query
 *  wrapper below and the WebGPU `occlusionTest`/`isOccluded` twin implement it;
 *  the 11-06 stale-verdict logic lives in the shared caller, not here. */
export interface SeaOcclusionHandle {
  arm(): void;
  visible(): boolean;
  reset(): void;
  dispose(): void;
}

/** Frames a query waits before it may decide (>= 2 keeps the read off the
 * critical path even when the GPU queue is a frame deep). */
const LATENCY = 2;

/** Is a proven-hidden verdict STALE for the current camera? Pure so the rule
 * (11-06 repro: look down, look back up, sea never came back) is testable
 * without GL. `turnDot` is the dot of the saved and current camera forward
 * (1 = same heading); `movedM`/`ageS` are from the moment the verdict landed.
 * Conservative in the safe direction: any doubt re-arms (one drawn frame). */
export function staleVerdict(
  ageS: number,
  movedM: number,
  turnDot: number,
  cfg: { recheckS: number; recheckM: number; recheckDeg: number }
): boolean {
  if (ageS >= cfg.recheckS) return true;
  if (movedM > cfg.recheckM) return true;
  return turnDot < Math.cos((cfg.recheckDeg * Math.PI) / 180);
}

export class SeaOcclusion implements SeaOcclusionHandle {
  /** The last completed verdict; only a proven 0-sample query sets it false. */
  private provenHidden = false;
  /** Issued queries, oldest first; an entry leaves when it decides. */
  private readonly ring: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  private armed = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly mesh: THREE.Mesh
  ) {
    mesh.onBeforeRender = (): void => {
      if (!this.armed || this.active) return;
      this.armed = false;
      this.active = this.gl.createQuery();
      if (this.active) this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED, this.active);
    };
    mesh.onAfterRender = (): void => {
      if (!this.active) return;
      this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED);
      this.ring.push(this.active);
      this.active = null;
    };
  }

  /** Allow exactly the NEXT draw of the mesh to carry a query (call once per
   * frame, after the offscreen sea passes). */
  arm(): void {
    this.armed = true;
  }

  /** Call once per frame before deciding visibility: poll the OLDEST issued
   * query once it is old enough; a completed one decides the verdict until
   * the next completion. True = the sea may be on screen. */
  visible(): boolean {
    if (this.ring.length >= LATENCY) this.poll(this.ring.shift()!);
    return !this.provenHidden;
  }

  /** Forget everything outstanding and re-arm the verdict as "visible" (the
   * camera left water range: the next coast must start from drawn, and the
   * first draw there re-queries). */
  reset(): void {
    this.provenHidden = false;
    for (const q of this.ring) this.gl.deleteQuery(q);
    this.ring.length = 0;
  }

  dispose(): void {
    this.mesh.onBeforeRender = (): void => {};
    this.mesh.onAfterRender = (): void => {};
    this.reset();
    this.armed = false;
  }

  /** Decide one query (issued >= LATENCY frames ago, so on a healthy queue
   * the read does not block) and fold it into the verdict. */
  private poll(q: WebGLQuery): void {
    if (!this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE)) {
      this.ring.unshift(q); // still pending: keep it oldest, retry next frame
      return;
    }
    this.provenHidden = this.gl.getQueryParameter(q, this.gl.QUERY_RESULT) === 0;
    this.gl.deleteQuery(q);
  }
}
