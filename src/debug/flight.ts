/* flight.ts - scripted camera path for ?bench=1.
 * Purpose: a deterministic camera move along the standard-pose route so two runs
 * (SwiftShader vs 3060) measure the same pixels; frame times are sampled from the
 * bus 'frame' event, i.e. the real loop cadence.
 * Invariants: the route advances at a FIXED SPEED (FLY_SPEED_M_S), not in a fixed
 * time: the old `u = t / seconds` form flew the ~115 km pose tour in every 20 s
 * window = 5.7 km/s, where NO vegetation scheme can keep the near ring fed and the
 * "flight" measured streaming churn over an empty field (flight proof,
 * 11-02: both builds drew 0-400 instances/second at t=1..20). yaw interpolates the
 * short way around; the flight unsubscribes on finish; the camera flies
 * `FLY_ALTITUDE_M` ABOVE THE GROUND at the point it is over, never at a fixed
 * height above sea level (see below).
 * How to change safely: keep sampling via bus 'frame' (not its own rAF), or
 * numbers stop matching the render loop. */
import type { PerspectiveCamera } from 'three';
import { wrapAngle, lerp } from '../core/math';
import type { Bus } from '../core/events';
import type { Pose } from '../app/App';
import type { Ground } from '../player/ground';

/** metres the bench flight stays above the surface under it.
 * The old code flew at `EYE` = 1.7 m above SEA LEVEL, and the route crosses ground
 * that is 150-770 m high: the camera spent most of every 20 s run inside solid rock,
 * so the headline fps and p50/p95/p99 were occlusion-culled numbers, not the cost of
 * the frame. 60 m is the "golf" altitude the user reviews at, and it keeps the
 * skyline in frame, which is what the LOD is measured on. */
export const FLY_ALTITUDE_M = 60;
/** Route speed, m/s. 20 m/s is the fast-drone stress reviews from the
 * air (72 km/h); the walking-speed case is the player rig's scripted `walk_path`.
 * A 20 s window then covers 400 m of route - with the near ring synchronous
 * (cellStream `nearSyncM`) the field around the camera is complete every frame. */
export const FLY_SPEED_M_S = 20;

export interface FlightResult {
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  frames: number;
  seconds: number;
}

/** Percentile of a sample list (q in 0..1); mutates nothing. */
function percentile(samples: number[], q: number): number {
  const s = [...samples].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1));
  return s[idx] ?? 0;
}

/** Frame-time percentiles over a window (the shared tail of both measurements). */
function summarize(dts: number[]): FlightResult {
  const total = dts.reduce((x, y) => x + y, 0);
  return {
    fps: +(dts.length / total).toFixed(2),
    p50: +(percentile(dts, 0.5) * 1000).toFixed(2),
    p95: +(percentile(dts, 0.95) * 1000).toFixed(2),
    p99: +(percentile(dts, 0.99) * 1000).toFixed(2),
    frames: dts.length,
    seconds: +total.toFixed(2)
  };
}

/** p50/p95/p99 of `seconds` of frames at a STILL camera (baseline table: one row
 * per standard pose). The camera is left where the caller put it - the harness sets
 * the pose and waits for its streams to converge first, because a window that lands
 * mid-stream measures the loader, not the pose. Sampling is the same bus 'frame'
 * hook the flight uses, so the two rows are directly comparable. */
export function sampleFrames(bus: Bus, seconds: number): Promise<FlightResult> {
  const { promise, resolve } = Promise.withResolvers<FlightResult>();
  const dts: number[] = [];
  let t = 0;
  const off = bus.on('frame', ({ dt }) => {
    t += dt;
    if (t > 0.5) dts.push(dt); // skip the two warm-up frames of the window
    if (t >= seconds) {
      off();
      resolve(summarize(dts));
    }
  });
  return promise;
}

export function flyPath(
  camera: PerspectiveCamera,
  poses: Pose[],
  bus: Bus,
  ground: Ground,
  seconds: number
): Promise<FlightResult> {
  const { promise, resolve } = Promise.withResolvers<FlightResult>();
  // Waypoint loop with per-segment lengths: the position is `speed * t` along
  // the polyline (looped), so the pixels are a function of world distance, not
  // of frame count or window length.
  const pts = [...poses, poses[0]!];
  const segLen: number[] = [];
  let loopM = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const L = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.z - pts[i]!.z);
    segLen.push(L);
    loopM += L;
  }
  const dts: number[] = [];
  let t = 0;

  const off = bus.on('frame', ({ dt }) => {
    t += dt;
    let d = (FLY_SPEED_M_S * Math.min(t, seconds)) % loopM;
    let seg = 0;
    while (seg < segLen.length - 1 && d > segLen[seg]!) {
      d -= segLen[seg]!;
      seg++;
    }
    // LINEAR within a segment: the old per-segment smoothstep was tuned for the
    // fixed-time tour (one whole segment per few seconds). At a constant 20 m/s
    // the camera covers a fraction of a km-scale segment per window and the
    // ease-in pinned it at the waypoint (11-02: 42 m travelled in 20 s).
    const f = Math.min(1, d / Math.max(segLen[seg]!, 1e-3));
    const a = pts[seg]!;
    const b = pts[seg + 1]!;
    const x = lerp(a.x, b.x, f);
    const z = lerp(a.z, b.z, f);
    // One heightAt per frame (about 0.5 M/s available) - the surface, plus the clearance.
    camera.position.set(x, ground.heightAt(x, z) + FLY_ALTITUDE_M, z);
    camera.rotation.set(
      lerp(a.pitch, b.pitch, f),
      a.yaw + wrapAngle(b.yaw - a.yaw) * f,
      0
    );
    if (t > 0.5) dts.push(dt); // skip spin-up
    if (t >= seconds) {
      off();
      resolve(summarize(dts));
    }
  });
  return promise;
}
