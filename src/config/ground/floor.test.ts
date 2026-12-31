/* floor.test.ts - R3 CP3.2 (docs/realism/R3_ground.md): the thatch floor under the sward.
 *
 * What this pins, in the order the bugs would come back:
 *  1. The OFF arm is an identity: both dials 0 means `mix(x, y, 0)` and `mix(1, ao, 0)`, so
 *     the killed plate IS the pre-CP3.2 plate - the brief's "OFF: 0, 0".
 *  2. The term AND its uniform are inside the same guard, so a live program carries neither
 *     (the pattern `uFloorDark` set at CP1.7). If the declaration ever moves outside the
 *     `#if`, the live program changes and the golden gate stops meaning what it says.
 *  3. `?rk=GROUND` is wired for REAL this time. RL3.1 shipped three layers with that name in
 *     `REAL_KILLS` and no shader reading `KILL_REAL_GROUND`, so the A/B arm the CP needed
 *     measured 0.000 and was dead (the row says so). These assertions are what stop a
 *     listed-but-unwired kill from shipping a second time.
 *  4. The CPU side asks `realGroupArmed('GROUND')`, not `realOn()`, so the kill pins the
 *     VALUES too and the arm is one plate, not half a look. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { REAL_KILLS } from '../../debug/kills';
import { GROUND_FLOOR_OFF, GROUND_FLOOR_REAL, GROUND_V1_REAL } from './floor';
import { REAL_V1 } from '../realism';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const uniforms = read('../../shaders/ground/groundUniforms.glsl');
const floorGlsl = read('../../shaders/ground/groundGrassFloor.glsl');
const groups = read('../../render/materials/groundUniformGroups.ts');
const material = read('../../render/terrain/terrainMaterial.ts');
const check = read('../../../tools/glsl_check.mjs');

describe('R3 CP3.2 the thatch floor under the sward', () => {
  it('ships the brief pair and an identity OFF arm', () => {
    // 0.65 -> 0.85: the m1 gap box measured G/R 1.315 at the brief's dial and the gate is
    // 1.05-1.2; floor.ts carries the two-row solve. floorAoK is the brief's 0.5.
    expect(GROUND_FLOOR_REAL).toEqual({ thatchMix: 0.35, floorAoK: 0.5 });
    expect(GROUND_FLOOR_REAL.thatchMix).toBeLessThan(1); // the blade mean never fully leaves
    expect(GROUND_FLOOR_OFF).toEqual({ thatchMix: 0, floorAoK: 0 });
    expect(REAL_V1.ground).toEqual(GROUND_V1_REAL);
    expect(REAL_V1.ground.floor).toBe(GROUND_FLOOR_REAL);
  });

  it('compiles the term and the uniform behind the SAME guard', () => {
    expect(uniforms).toContain('#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)');
    expect(uniforms).toContain('uniform vec2 uFloor;');
    expect(floorGlsl).toContain('#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)');
    // the two lines of the brief, on the values the stage actually has: the resolved ground
    // colour (the thatch won the splat there) and the same blend's AO channel - and the
    // function that holds them is compiled by the SAME guard as its uniform, so a live
    // program has neither.
    expect(floorGlsl).toContain('vec3 groundThatchFloor(vec3 floorCol, vec3 resolvedAlb, float resolvedAo, float cover)');
    expect(floorGlsl).toContain('vec3 col = mix(floorCol, resolvedAlb, uFloor.x * cover);');
    expect(floorGlsl).toContain('col *= mix(1.0, resolvedAo, uFloor.y * cover);');
    // called BEFORE the grass paint, which is the only reason `go.albedo` is still the scan
    expect(floorGlsl).toContain('grassCol = groundThatchFloor(grassCol, go.albedo, go.sr.g, gapK);');
    // RL3.R (user aerial review 11-14): the gap term is a BETWEEN-BLADES term, and the
    // meadow_thatch layer is grass ground - both fade with the blades' own cover.
    expect(floorGlsl).toContain('float cover = bladeCoverAt(gi.viewZ);');
    expect(floorGlsl).toContain('go.albedo = mix(go.albedo, grassCol, thatchW * (1.0 - gapK));');
    // the WINDOW, not the raw square: (r0/d)^2 is at 0.05 while the blades still read, and
    // mixing by it alone took m1's near gaps' thatch with the far brown.
    expect(floorGlsl).toContain('float gapK = smoothstep(0.0, 0.12, cover);');
    expect(floorGlsl.indexOf('float cover = bladeCoverAt(')).toBeLessThan(
      floorGlsl.indexOf('grassCol = groundThatchFloor(')
    );
    expect(floorGlsl.indexOf('grassCol = groundThatchFloor(')).toBeLessThan(
      floorGlsl.indexOf('go.albedo = mix(go.albedo, grassCol, gd * uGrassGroundTint);')
    );
  });

  it('has a live program that never carries the uniform', () => {
    // Everything between the guard and its `#endif` is the real arm only: the declaration
    // must sit inside it, so slicing the guarded block out leaves no `uFloor` behind.
    const start = uniforms.indexOf('#if defined(REAL_GROUND)');
    const end = uniforms.indexOf('#endif', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(uniforms.slice(start, end)).toContain('uniform vec2 uFloor;');
    // `uFloorDark`/`uFloorShade*` are OTHER uniforms (CP1.7); this asserts on `uFloor` itself
    const liveArm = uniforms.replace(uniforms.slice(start, end), '');
    expect(liveArm).not.toMatch(/\buFloor\b(?!Dark|Shade)/);
  });

  it('wires ?rk=GROUND for real: a define, a variant, and a value arm', () => {
    expect(REAL_KILLS).toContain('GROUND');
    expect(material).toContain('GROUND: true'); // realDefines({ GROUND: true }) on the terrain
    expect(groups).toContain("realGroupArmed('GROUND')");
    // the compile of both arms is checked by npm run check, so a broken guard cannot ship
    expect(check).toContain("'REAL_GROUND'");
    expect(check).toContain("'REAL_GROUND KILL_REAL_GROUND'");
  });
});
