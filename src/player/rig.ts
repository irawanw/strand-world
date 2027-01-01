/* rig.ts - the pure first-person rig (P1.6): walk/run/jump/slide/head-bob
 * and a debug fly mode. No DOM, no three.js: step(dt, input) is deterministic,
 * so the slope rules are unit-testable (AGENTS: player sim must run in Node).
 * Model: the rig is a point at eye height on H(x,z). Uphill drive scales
 * 1 -> 0 between slowSlopeDeg and slideSlopeDeg; above slideSlopeDeg uphill
 * input is blocked entirely and the rig slides down-gradient at a fixed
 * speed (so you can NEVER walk up a 45° face - the P1.6 acceptance test).
 * Stances: stand / crouch (crouchEyeM) / creep (creepEyeM) only change eye height
 * and move speed; the eye eases between them at stanceEaseMps (no jump cut).
 * Head bob is driven by travelled distance (not time), phase = 2π·dist·
 * cyclesPerMetre, amplitude scaled by current speed ratio.
 * How to change safely: keep `bobOffset` separate from pos.y (camera reads
 * pos.y + bobOffset); scripted shots depend on step-determinism. The world
 * edge is clamped here (not in the caller) so every consumer is safe. */
import { clampToWorld } from '../core/math';
import { WORLD_REACH_M } from '../config/terrain';
import type { Ground } from './ground';
import type { PlayerTuning } from '../config/player';

export interface RigInput {
  /** -1..1 forward drive along view yaw. */
  fwd: number;
  /** -1..1 strafe right. */
  strafe: number;
  /** fly: up; jump: edge-triggered by the caller. */
  up: boolean;
  down: boolean;
  fast: boolean;
}

export type RigMode = 'walk' | 'fly';
/** Eye height state on foot; toggled by the caller, eased inside step(). */
export type RigStance = 'stand' | 'crouch' | 'creep';

const ZERO: RigInput = { fwd: 0, strafe: 0, up: false, down: false, fast: false };

export class PlayerRig {
  pos = { x: 0, y: 0, z: 0 };
  yaw = 0; // radians around +Y; 0 faces -Z (App pose convention)
  pitch = 0;
  mode: RigMode = 'walk';
  stance: RigStance = 'stand';
  /** Visual-only vertical camera offset from head bob, metres. */
  bobOffset = 0;
  /** Telemetry for the debug GUI / __STRAND.info (written every step). */
  slopeDeg = 0;
  speedMps = 0;
  grounded = true;

  private velY = 0;
  private bobPhase = 0;
  /** Current eye height above the ground: eases toward the stance's target. */
  private eyeNow: number;

  constructor(
    private readonly ground: Ground,
    private readonly cfg: PlayerTuning
  ) {
    this.eyeNow = cfg.eyeM;
  }

  /** Footfalls since the reset: one at every low point of the head bob. */
  get strides(): number {
    return Math.floor(this.bobPhase / (Math.PI * 2) + 0.25);
  }

  /** Place the rig at (x,z) with the given view. `y` defaults to the standing
   * eye height on H(x,z); an explicit y (a shot pose that starts in the air)
   * leaves the rig airborne, so gravity brings it down instead of teleporting
   * the camera the first time the player presses a key. */
  reset(x: number, z: number, yaw: number, pitch: number, y?: number): void {
    this.pos.x = x;
    this.pos.z = z;
    const stand = this.ground.heightAt(x, z) + this.cfg.eyeM;
    this.pos.y = y ?? stand;
    this.yaw = yaw;
    this.pitch = pitch;
    this.velY = 0;
    this.stance = 'stand';
    this.eyeNow = this.cfg.eyeM;
    this.grounded = Math.abs(this.pos.y - stand) <= this.cfg.groundSnapM;
    this.bobOffset = 0;
    this.bobPhase = 0;
  }

  /** Toggle a low stance on foot: pressing the same one again stands up. */
  toggleStance(stance: Exclude<RigStance, 'stand'>): void {
    if (this.mode === 'walk') this.stance = this.stance === stance ? 'stand' : stance;
  }

  /** From a low stance this stands up instead of jumping. */
  jump(): void {
    if (this.stance !== 'stand') {
      this.stance = 'stand';
      return;
    }
    if (this.mode === 'walk' && this.grounded) {
      this.velY = this.cfg.jumpSpeedMps;
      this.grounded = false;
    }
  }

  step(dt: number, input: RigInput = ZERO): void {
    if (this.mode === 'fly') {
      this.stepFly(dt, input);
      return;
    }
    this.easeEye(dt);
    const stanceK =
      this.stance === 'crouch' ? this.cfg.crouchSpeedK : this.stance === 'creep' ? this.cfg.creepSpeedK : 1;
    const speed = (input.fast ? this.cfg.runSpeedMps : this.cfg.walkSpeedMps) * stanceK;

    const { dx, dz } = this.drive(input);

    // slope gating: uphill blocked, downhill allowed at full speed
    const { gx, gz } = this.ground.gradient(this.pos.x, this.pos.z);
    const slope = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
    const goingUphill = dx * gx + dz * gz > 0;
    const ramp =
      slope <= this.cfg.slowSlopeDeg
        ? 1
        : Math.max(
            0,
            1 - (slope - this.cfg.slowSlopeDeg) / (this.cfg.slideSlopeDeg - this.cfg.slowSlopeDeg)
          );
    const uphillFactor = goingUphill ? ramp : 1;
    const blocked = goingUphill && slope >= this.cfg.slideSlopeDeg;

    let movedX = 0;
    let movedZ = 0;
    if (this.grounded && !blocked) {
      movedX = dx * speed * uphillFactor * dt;
      movedZ = dz * speed * uphillFactor * dt;
      this.pos.x += movedX;
      this.pos.z += movedZ;
    }

    // slide: steeper than slideSlopeDeg and grounded -> down-gradient
    if (this.grounded && slope >= this.cfg.slideSlopeDeg) {
      const g = Math.hypot(gx, gz) || 1;
      const sx = (-gx / g) * this.cfg.slideSpeedMps * dt;
      const sz = (-gz / g) * this.cfg.slideSpeedMps * dt;
      this.pos.x += sx;
      this.pos.z += sz;
      movedX += sx;
      movedZ += sz;
    }
    // world edge: the terrain ends abruptly at +-8192 m, so the rig is held
    // inside WORLD_REACH_M (same rule as the shot poses).
    this.clampToEdge();

    this.vertical(dt);

    // head bob from travelled distance, amplitude by speed ratio
    const travelled = Math.hypot(movedX, movedZ);
    const ratio = speed > 0 ? Math.min(1, travelled / (speed * dt)) : 0;
    this.bobPhase += travelled * this.cfg.bobCyclesPerMetre * Math.PI * 2;
    // the bob shrinks with the eye height, so a camera on the ground stays above it
    const bobK = this.cfg.eyeM > 0 ? this.eyeNow / this.cfg.eyeM : 1;
    this.bobOffset = Math.sin(this.bobPhase) * this.cfg.bobAmpM * ratio * bobK;

    this.slopeDeg = slope;
    this.speedMps = travelled / dt;
  }

  /** The view-plane drive: yaw-forward plus yaw-right, clamped to unit length
   * so a diagonal key press is not faster than a straight one. */
  private drive(input: RigInput): { dx: number; dz: number } {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    let dx = fx * input.fwd + -fz * input.strafe;
    let dz = fz * input.fwd + fx * input.strafe;
    const drive = Math.hypot(dx, dz);
    if (drive > 1) {
      dx /= drive;
      dz /= drive;
    }
    return { dx, dz };
  }

  /** Move the eye toward the current stance's height at stanceEaseMps. */
  private easeEye(dt: number): void {
    const target =
      this.stance === 'crouch' ? this.cfg.crouchEyeM : this.stance === 'creep' ? this.cfg.creepEyeM : this.cfg.eyeM;
    const maxStep = this.cfg.stanceEaseMps * dt;
    this.eyeNow += Math.max(-maxStep, Math.min(maxStep, target - this.eyeNow));
  }

  /** Ground snap + gravity for one step: snap while grounded and vertically
   * still, else free-fall until the ground rises to meet the eye. */
  private vertical(dt: number): void {
    const gh = this.ground.heightAt(this.pos.x, this.pos.z) + this.eyeNow;
    if (this.grounded && this.velY === 0) {
      if (Math.abs(gh - this.pos.y) <= this.cfg.groundSnapM) this.pos.y = gh;
      else {
        this.grounded = false; // walked off a ledge
      }
    }
    if (!this.grounded) {
      this.velY -= this.cfg.gravityMps2 * dt;
      this.pos.y += this.velY * dt;
      if (this.pos.y <= gh) {
        this.pos.y = gh;
        this.velY = 0;
        this.grounded = true;
      }
    }
  }

  private stepFly(dt: number, input: RigInput): void {
    const v = input.fast ? this.cfg.fastFlySpeedMps : this.cfg.flySpeedMps;
    // fwd drives along the full view vector (pitch-aware); strafe stays
    // horizontal so the rig never drifts sideways when looking down.
    const cp = Math.cos(this.pitch);
    const fx = -Math.sin(this.yaw) * cp;
    const fz = -Math.cos(this.yaw) * cp;
    const fy = Math.sin(this.pitch);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const dx = (fx * input.fwd + rx * input.strafe) * v * dt;
    const dy = fy * input.fwd * v * dt + (input.up ? v * dt : 0) - (input.down ? v * dt : 0);
    const dz = (fz * input.fwd + rz * input.strafe) * v * dt;
    this.pos.x += dx;
    this.pos.y += dy;
    this.pos.z += dz;
    const floor = this.ground.heightAt(this.pos.x, this.pos.z) + 2;
    if (this.pos.y < floor) this.pos.y = floor;
    this.clampToEdge();
    this.slopeDeg = 0;
    this.speedMps = Math.hypot(dx, dy, dz) / dt;
    this.grounded = false;
  }

  private clampToEdge(): void {
      this.pos.x = clampToWorld(this.pos.x, WORLD_REACH_M, 0);
    this.pos.z = clampToWorld(this.pos.z, WORLD_REACH_M, 0);
  }
}
