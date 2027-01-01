/* player.ts - the player System: DOM input -> PlayerRig -> camera.
 * Purpose: wires keyboard/mouse to the deterministic rig and writes the
 * camera every frame. Replaces the P1.4b flyCam (F toggles fly mode).
 * Inputs: keydown/keyup (WASD, Shift, Space, F, C crouch, Z creep), pointer drag (yaw/pitch —
 * pointer lock arrives with P11 gameplay).
 * Outputs: camera.position = rig.pos + bobOffset; camera.rotation (YXZ);
 * params.player = live telemetry (eye height above ground, slope, speed).
 * Invariants: the rig keeps the App pose convention (yaw 0 faces -Z); the
 * initial view is taken from the camera (set by App.applyPose), so shot poses
 * and the player agree — a camera more than 3 m above H starts in fly mode (the
 * scenery poses keep their view), a grounded one starts on foot. `scripted`
 * mode (walk_path pose) snaps to the ground and feeds a deterministic input
 * timeline instead of DOM input, so shots are reproducible.
 * Also: `U.uRealMacro`, the realism MACRO state (docs/realism/R0_baseline.md CP0.4) - the eye
 * height above the ground turned into 0..1 and eased. It is written every frame, INCLUDING on
 * a still pose camera the player never engages, because a macro plate is shot with `?cam=` and
 * the harness reads `info().macro`. No shader reads it yet (R3/R9 will, behind their defines).
 * How to change safely: all sim rules live in rig.ts — keep this file thin;
 * scripted timeline steps are FIXED_DT multiples, never wall-clock. */
import { pageSearch } from '../core/pageSearch';
import * as THREE from 'three';
import { HeightGround } from './ground';
import { PlayerRig, type RigInput } from './rig';
/** LAB V2 (render/scatter/sotmOakSystem.ts): `?oaklab=1` parks the walker under an orbit camera. */
const OAK_LAB = typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('oaklab') === '1';
import { PLAYER_V1 } from '../config/player';
import type { System } from '../app/systems';
import type { Params } from '../app/params';
import type { DemMap } from '../world/dem/demMap';
import { crouchQueryFrom } from '../config/habitatLabQuery';
import { REAL_V1, type MacroTuning } from '../config/realism';
import { smoothstep } from '../core/math';
import { U } from '../render/shared/uniforms';

/** Scripted walk (walk_path pose): drive forward from step 30 to step 700
 * (11.7 s), running after 1 s; shots sample it at tools/poses.json steps. */
const SCRIPT_START_STEP = 30;
const SCRIPT_END_STEP = 700;

/** A camera higher than this above the ground starts/stays in fly mode
 * (the boot rule; teleportPose mirrors it). */
const FLY_START_AGL_M = 3;
/** The near plane App.ts builds the camera with. */
const STANDING_NEAR_M = 0.3;

/** Macro target for one eye height: 1 at or below `eyeMaxM` (crouched), 0 at or above
 * `eyeMinOffM` (standing), smoothstep in between - the ease band, so a crouch never pops. */
export function macroTarget(eyeM: number, cfg: MacroTuning): number {
  return 1 - smoothstep(cfg.eyeMaxM, cfg.eyeMinOffM, eyeM);
}

export class PlayerSystem implements System {
  readonly name = 'player';
  private readonly ground: HeightGround;
  private readonly rig: PlayerRig;
  private readonly keys = new Set<string>();
  private drag: { x: number; y: number } | null = null;
  private stepCount = 0;
  private engaged = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    seed: number,
    private readonly params: Params,
    private readonly scripted: boolean,
    dem: DemMap | null = null
  ) {
    // the DEM: the walk surface is the field the mesh was baked from, so the feet
    // stand on the surveyed ground, not on the noise that used to be under it.
    this.ground = new HeightGround(seed, dem);
    this.rig = new PlayerRig(this.ground, PLAYER_V1);
    // A pose camera in the air (default/side/wide are 300-400 m up) starts in fly
    // mode so the view is kept; a camera at ground level starts on foot.
    this.rig.reset(
      camera.position.x,
      camera.position.z,
      camera.rotation.y,
      camera.rotation.x,
      scripted ? undefined : camera.position.y
    );
    if (!scripted && this.rig.pos.y - this.ground.heightAt(this.rig.pos.x, this.rig.pos.z) > FLY_START_AGL_M)
      this.rig.mode = 'fly';
    // `?crouch=1` (docs/realism CP0.4): the page starts crouched. The rig eases its own eye
    // down for play; a pose camera that is ON FOOT is lowered to the crouched eye, so
    // `?cam=...&crouch=1` measures the macro view. The fly rule above has already run, so an
    // airborne pose (scenery cameras sit hundreds of metres up) is left exactly as it is -
    // that is fly mode, not a standing player. The guard is `> crouchEyeM` and not
    // `<= eyeM`: a hand-authored cam string's y is the surveyed ground + 1.75, so a standing
    // eye can sit a few centimetres above PLAYER_V1.eyeM (measured at c1: 19.25 - 17.5).
    if (!scripted && this.rig.mode === 'walk' && crouchQueryFrom(pageSearch())) {
      this.rig.stance = 'crouch';
      const gh = this.ground.heightAt(camera.position.x, camera.position.z);
      if (camera.position.y - gh > PLAYER_V1.crouchEyeM)
        camera.position.y = gh + PLAYER_V1.crouchEyeM;
    }
    if (!scripted) {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('pointerdown', this.onPointerDown);
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('pointerup', this.onPointerUp);
    }
  }

  /** `App.setPose` teleports the camera; the rig must follow it. The
   * mode picks walk/fly by the boot rule: a pose standing on the ground
   * walks at walkSpeedMps, an airborne one flies. The camera itself is not
   * touched here - update() only copies rig->camera once the player engages,
   * so still poses and golden plates are unaffected. */
  teleportPose(): void {
    if (this.scripted) return; // the walk_path timeline owns the rig
    const p = this.camera.position;
    this.rig.reset(p.x, p.z, this.camera.rotation.y, this.camera.rotation.x, p.y);
    this.rig.mode =
      p.y - this.ground.heightAt(p.x, p.z) > FLY_START_AGL_M ? 'fly' : 'walk';
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
    this.engaged = true;
    if (e.code === 'KeyF') this.rig.mode = this.rig.mode === 'walk' ? 'fly' : 'walk';
    if (e.code === 'KeyC' && !e.repeat) this.rig.toggleStance('crouch');
    if (e.code === 'KeyZ' && !e.repeat) this.rig.toggleStance('creep');
    if (e.code === 'Space' && this.rig.mode === 'walk') this.rig.jump();
  };
  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
  private readonly onPointerDown = (e: PointerEvent): void => {
    this.drag = { x: e.clientX, y: e.clientY };
    this.engaged = true;
  };
  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.drag) return;
    this.rig.yaw -= (e.clientX - this.drag.x) * 0.0025;
    this.rig.pitch = Math.min(1.5, Math.max(-1.5, this.rig.pitch - (e.clientY - this.drag.y) * 0.0025));
    this.drag = { x: e.clientX, y: e.clientY };
  };
  private readonly onPointerUp = (): void => {
    this.drag = null;
  };

  private readInput(): RigInput {
    const keys = this.keys;
    return {
      fwd: (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0),
      strafe: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
      up: keys.has('Space'),
      down: keys.has('KeyC'),
      fast: keys.has('ShiftLeft') || keys.has('ShiftRight')
    };
  }

  update(dt: number): void {
    this.writeMacro(dt); // runs on a still pose too: a macro plate has no engaged player
    if (!this.scripted && !this.engaged) return; // shot poses keep the camera
    if (OAK_LAB) return; // LAB V2 (?oaklab=1): the orbit camera owns the view, the walker is parked
    this.stepCount++;
    const input: RigInput = this.scripted
      ? {
          fwd: this.stepCount >= SCRIPT_START_STEP && this.stepCount <= SCRIPT_END_STEP ? 1 : 0,
          strafe: 0,
          up: false,
          down: false,
          fast: this.stepCount >= SCRIPT_START_STEP + 60 // break into a run after 1 s
        }
      : this.readInput();
    this.rig.step(dt, input);
    this.camera.position.set(this.rig.pos.x, this.rig.pos.y + this.rig.bobOffset, this.rig.pos.z);
    this.camera.rotation.set(this.rig.pitch, this.rig.yaw, 0);
    this.followNearPlane();
    this.params.player.aglM = this.rig.pos.y - this.ground.heightAt(this.rig.pos.x, this.rig.pos.z);
    this.params.player.slopeDeg = this.rig.slopeDeg;
    this.params.player.speedMps = this.rig.speedMps;
    this.params.player.flying = this.rig.mode === 'fly';
    this.params.player.strides = this.rig.strides;
    this.params.player.grounded = this.rig.grounded;
    // PT.13 CP1: the fly probe's truth (walk_fps FLY=1 verifies the mode, never toggles blind).
    (window as unknown as { __PLAYER_FLY?: boolean }).__PLAYER_FLY = this.rig.mode === 'fly';
  }

  /** Ease `U.uRealMacro` toward the current eye height (config/realism.ts `macro`). The eye
   * comes off the CAMERA, so the play rig and a `?cam=` pose follow one rule; a fly pose sits
   * hundreds of metres up, which the band turns into a clean 0. */
  private writeMacro(dt: number): void {
    const gh = this.ground.heightAt(this.camera.position.x, this.camera.position.z);
    const eyeM = Math.max(0, this.camera.position.y - gh);
    const k = Math.min(1, dt / REAL_V1.macro.easeS);
    U.uRealMacro.value += (macroTarget(eyeM, REAL_V1.macro) - U.uRealMacro.value) * k;
  }

  /** A low eye needs a nearer near plane or the ground clips the view (see
   * nearPerEyeM). Above 0.6 m this is the App's own value, untouched. */
  private followNearPlane(): void {
    const eye = this.rig.pos.y - this.ground.heightAt(this.rig.pos.x, this.rig.pos.z);
    const near = Math.max(PLAYER_V1.nearMinM, Math.min(STANDING_NEAR_M, eye * PLAYER_V1.nearPerEyeM));
    if (near !== this.camera.near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  dispose(): void {
    if (!this.scripted) {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('pointerdown', this.onPointerDown);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
    }
  }
}
