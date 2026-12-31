/* rig.test.ts - P1.6 acceptance: slope rules, jump, bob (synthetic grounds).
 * The rig must be deterministic: same input timeline => same positions, so
 * scripted shot frames are reproducible. Grounds here are planes/ledges —
 * no noise, so expectations are exact. */
import { describe, expect, it } from 'vitest';
import { PlayerRig, type RigInput } from './rig';
import type { Ground } from './ground';
import { PLAYER_V1 } from '../config/player';
import { LOD_V1, WORLD_EDGE_MARGIN_M } from '../config/terrain';

const DT = 1 / 60;
const EYE = PLAYER_V1.eyeM;

class PlaneGround implements Ground {
  constructor(
    private readonly gx: number,
    private readonly gz: number
  ) {}
  heightAt(x: number, z: number): number {
    return this.gx * x + this.gz * z;
  }
  gradient(): { gx: number; gz: number } {
    return { gx: this.gx, gz: this.gz };
  }
  slopeDeg(): number {
    return (Math.atan(Math.hypot(this.gx, this.gz)) * 180) / Math.PI;
  }
}

/** step function with a 10 m drop at x = 0 (cliff edge). */
const LedgeGround: Ground = {
  heightAt: (x: number): number => (x < 0 ? 0 : -10),
  gradient: () => ({ gx: 0, gz: 0 }),
  slopeDeg: () => 0
};

const input = (fwd: number, fast = false): RigInput => ({
  fwd,
  strafe: 0,
  up: false,
  down: false,
  fast
});

function run(rig: PlayerRig, steps: number, inp: RigInput = input(0)): void {
  for (let i = 0; i < steps; i++) rig.step(DT, inp);
}

function makeRig(ground: Ground, x = 0, z = 0, yaw = -Math.PI / 2): PlayerRig {
  const rig = new PlayerRig(ground, PLAYER_V1);
  rig.reset(x, z, yaw, 0);
  return rig;
}

describe('PlayerRig slope rules', () => {
  it('cannot walk up a 45° slope; slides downhill instead', () => {
    const rig = makeRig(new PlaneGround(1, 0)); // +x rises at 45°
    const y0 = rig.pos.y;
    run(rig, 120, input(1)); // 2 s of full drive uphill
    expect(rig.pos.x).toBeLessThanOrEqual(0); // never gained height
    expect(rig.pos.y).toBeLessThanOrEqual(y0);
    expect(rig.pos.y).toBeLessThan(y0); // slid down
  });

  it('walks at full speed on flat ground', () => {
    const rig = makeRig(new PlaneGround(0, 0));
    run(rig, 60, input(1));
    expect(rig.pos.x).toBeCloseTo(PLAYER_V1.walkSpeedMps, 1);
    expect(Math.abs(rig.pos.y - EYE)).toBeLessThan(PLAYER_V1.bobAmpM + 1e-6);
  });

  it('slows linearly between slowSlopeDeg and slideSlopeDeg', () => {
    const slope = 25;
    const g = Math.tan((slope * Math.PI) / 180);
    const rig = makeRig(new PlaneGround(g, 0));
    run(rig, 60, input(1));
    const ramp = 1 - (slope - PLAYER_V1.slowSlopeDeg) / (PLAYER_V1.slideSlopeDeg - PLAYER_V1.slowSlopeDeg);
    expect(rig.pos.x).toBeCloseTo(PLAYER_V1.walkSpeedMps * ramp, 1);
  });

  it('walks downhill at full speed', () => {
    const g = Math.tan((60 * Math.PI) / 180);
    const rig = makeRig(new PlaneGround(g, 0));
    run(rig, 60, input(-1)); // drive -x = downhill here
    expect(-rig.pos.x).toBeGreaterThan(PLAYER_V1.walkSpeedMps * 0.95);
  });

  it('falls when walking off a ledge and lands at ground+eye', () => {
    const rig = makeRig(LedgeGround, -1, 0);
    run(rig, 90, input(1));
    expect(rig.pos.y).toBeCloseTo(-10 + EYE, 2); // landed on the lower shelf
  });
});

describe('PlayerRig jump and fly', () => {
  it('jump arcs up and lands back on the ground', () => {
    const rig = makeRig(new PlaneGround(0, 0));
    rig.jump();
    run(rig, 15);
    expect(rig.pos.y).toBeGreaterThan(EYE + 0.5);
    run(rig, 60);
    expect(rig.pos.y).toBeCloseTo(EYE, 3); // grounded again
  });

  it('reset with an explicit height starts airborne and lands on the ground', () => {
    const rig = new PlayerRig(new PlaneGround(0, 0), PLAYER_V1);
    rig.reset(0, 0, 0, 0, 20); // a scenery pose 20 m above the ground
    expect(rig.grounded).toBe(false);
    run(rig, 240); // 4 s of gravity
    expect(rig.pos.y).toBeCloseTo(EYE, 3);
    expect(rig.grounded).toBe(true);
  });

  it('fly mode rises with up and clamps above ground+2', () => {
    const rig = makeRig(new PlaneGround(0, 0));
    rig.mode = 'fly';
    run(rig, 30, { fwd: 0, strafe: 0, up: true, down: false, fast: false });
    expect(rig.pos.y).toBeGreaterThan(EYE + 10);
    run(rig, 120, { fwd: 0, strafe: 0, up: false, down: true, fast: false });
    expect(rig.pos.y).toBeCloseTo(2, 3); // floor, not below
  });
});

describe('PlayerRig head bob', () => {
  it('oscillates while walking and vanishes when idle', () => {
    const rig = makeRig(new PlaneGround(0, 0));
    let maxAbs = 0;
    let minAbs = Infinity;
    for (let i = 0; i < 120; i++) {
      rig.step(DT, input(1));
      maxAbs = Math.max(maxAbs, rig.bobOffset);
      minAbs = Math.min(minAbs, rig.bobOffset);
    }
    expect(maxAbs).toBeGreaterThan(0.01); // real oscillation
    expect(minAbs).toBeLessThan(-0.01);
    expect(maxAbs).toBeLessThanOrEqual(PLAYER_V1.bobAmpM + 1e-9);
    rig.step(DT); // idle
    expect(Math.abs(rig.bobOffset)).toBeLessThan(1e-9);
  });

  it('is deterministic: identical timelines give identical positions', () => {
    const a = makeRig(new PlaneGround(0.1, -0.05));
    const b = makeRig(new PlaneGround(0.1, -0.05));
    run(a, 200, input(1, true));
    run(b, 200, input(1, true));
    expect(a.pos).toEqual(b.pos);
    expect(a.bobOffset).toBe(b.bobOffset);
  });
});

describe('PlayerRig world edge', () => {
  const limit = LOD_V1.worldSizeM / 2 - WORLD_EDGE_MARGIN_M; // 7992 m

  it('walk cannot leave the world: position clamps inside the margin', () => {
    const rig = makeRig(new PlaneGround(0, 0), limit - 5, 0); // heading +X
    run(rig, 120, input(1, true)); // 18 m of drive, only 5 m available
    expect(rig.pos.x).toBeCloseTo(limit, 6);
  });

  it('fly cannot leave the world either', () => {
    const rig = makeRig(new PlaneGround(0, 0), limit - 100, 0); // heading +X
    rig.mode = 'fly';
    run(rig, 600, { fwd: 1, strafe: 0, up: false, down: false, fast: true });
    expect(rig.pos.x).toBeCloseTo(limit, 6);
    expect(rig.pos.z).toBeCloseTo(0, 6);
  });
});

describe('PlayerRig stances', () => {
  const flat = new PlaneGround(0, 0);
  const eyeAfter = (rig: PlayerRig, steps = 120): number => {
    run(rig, steps);
    return rig.pos.y;
  };

  it('crouch and creep settle at their eye heights, the same key stands up', () => {
    const rig = makeRig(flat);
    rig.toggleStance('crouch');
    expect(eyeAfter(rig)).toBeCloseTo(PLAYER_V1.crouchEyeM, 5);
    rig.toggleStance('creep');
    expect(eyeAfter(rig)).toBeCloseTo(PLAYER_V1.creepEyeM, 5);
    rig.toggleStance('creep');
    expect(eyeAfter(rig)).toBeCloseTo(EYE, 5);
  });

  it('the eye eases: no step moves further than stanceEaseMps allows', () => {
    const rig = makeRig(flat);
    rig.toggleStance('creep');
    let y = rig.pos.y;
    for (let i = 0; i < 60; i++) {
      rig.step(DT);
      expect(Math.abs(rig.pos.y - y)).toBeLessThanOrEqual(PLAYER_V1.stanceEaseMps * DT + 1e-9);
      y = rig.pos.y;
    }
  });

  it('low stances are slower, and creep never bobs below the ground', () => {
    const rig = makeRig(flat);
    rig.toggleStance('creep');
    run(rig, 120);
    const x0 = rig.pos.x;
    for (let i = 0; i < 60; i++) {
      rig.step(DT, input(1));
      expect(rig.pos.y + rig.bobOffset).toBeGreaterThan(0);
    }
    expect(Math.abs(rig.pos.x - x0)).toBeCloseTo(PLAYER_V1.walkSpeedMps * PLAYER_V1.creepSpeedK, 3);
  });

  it('Space stands up from a low stance without jumping', () => {
    const rig = makeRig(flat);
    rig.toggleStance('crouch');
    run(rig, 120);
    rig.jump();
    expect(rig.stance).toBe('stand');
    expect(rig.grounded).toBe(true);
  });

  it('fly mode ignores the stance keys', () => {
    const rig = makeRig(flat);
    rig.mode = 'fly';
    rig.toggleStance('crouch');
    expect(rig.stance).toBe('stand');
  });
});
