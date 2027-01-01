/* sound.test.ts - the sound's rules: what a step lands on, who sings when, takes that do not repeat, steps with the bob. */
import { existsSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BIRDS, SOUNDSCAPES, STEP_SOUNDS, SURF_V1 } from '../config/sound';
import { PLAYER_V1 } from '../config/player';
import { PlayerRig } from '../player/rig';
import { createHeightField } from '../world/height/createField';
import { birdShare, singingAt, whoSings } from './birds';
import { Footings, pickFooting } from './footing';
import { otherTake } from './soundBank';
import { pinkNoise, windLoudness } from './windVoice';

const flat = { heightAt: () => 0, gradient: () => ({ gx: 0, gz: 0 }), slopeDeg: () => 0 };
const forward = (fast: boolean) => ({ fwd: 1, strafe: 0, up: false, down: false, fast });

describe('footing', () => {
  it('answers each ground by its share, sharpened', () => {
    expect(pickFooting({ sand: 1 }, 0.99)).toBe('sand');
    let sand = 0;
    for (let i = 0; i < 1000; i++) if (pickFooting({ sand: 0.75, grass: 0.25 }, (i + 0.5) / 1000) === 'sand') sand++;
    expect(sand).toBe(900);
  });
  it('splashes under water and sounds of stone on stairs', () => {
    const h = createHeightField(7), wet = Object.assign(Object.create(h) as typeof h, { heightAt: () => -1 });
    expect(new Footings(7, wet, () => -Infinity).sharesAt(0, 0)).toEqual({ water: 1 });
    expect(new Footings(7, h, () => 3).sharesAt(0, 0)).toEqual({ rock: 1 });
  });
  it('finds a ground everywhere', () => {
    const f = new Footings(7, createHeightField(7), () => -Infinity);
    for (let i = 0; i < 40; i++) expect(STEP_SOUNDS[f.footingAt(i * 137 - 2500, i * 91 - 1800, (i % 10) / 10)]).toBeDefined();
  });
});

describe('recordings', () => {
  it('every file named is there, and no take follows itself', () => {
    const files = [...Object.values(STEP_SOUNDS), ...Object.values(BIRDS)].map((r) => r.file);
    for (const f of [...files, SURF_V1.file, ...Object.values(SOUNDSCAPES).map((s) => s.night)])
      expect(existsSync(`assets/sound/${f}.ogg`) && statSync(`assets/sound/${f}.ogg`).size > 5000, f).toBe(true);
    const seen = new Set<number>();
    for (let i = 0; i < 100; i++) { const k = otherTake(8, 3, i / 100); expect(k).not.toBe(3); expect(k).toBeLessThan(8); seen.add(k); }
    expect(seen.size).toBe(7);
  });
});

describe('birds', () => {
  it('sing by day, most in the woods, hardly on sand', () => {
    expect(singingAt(2)).toBe(0);
    expect(singingAt(7)).toBeGreaterThan(singingAt(13));
    const at = (trees: number, bare: number, sea = 0): number => birdShare({ trees, bare, sea });
    expect(at(1, 0)).toBeCloseTo(1);
    expect(at(0, 0)).toBeGreaterThan(at(0, 1) * 5);
  });
  it('gulls keep to the sea', () => {
    const who = (sea: number): Set<string | undefined> =>
      new Set(Array.from({ length: 200 }, (_, i) => whoSings(SOUNDSCAPES.mild.birds, { trees: 0.5, bare: 0, sea }, i / 200)));
    expect(who(0).has('gull')).toBe(false);
    expect(who(1).has('gull')).toBe(true);
  });
});

describe('steps and wind', () => {
  it('a footfall at every low point of the bob', () => {
    const rig = new PlayerRig(flat, PLAYER_V1);
    rig.reset(0, 0, 0, 0);
    let last = 0, falls = 0;
    for (let i = 0; i < 600; i++) {
      rig.step(1 / 60, forward(false));
      if (rig.strides !== last) { falls++; last = rig.strides; expect(rig.bobOffset).toBeLessThan(-0.8 * PLAYER_V1.bobAmpM); }
    }
    expect(falls).toBe(Math.floor(10 * PLAYER_V1.walkSpeedMps * PLAYER_V1.bobCyclesPerMetre + 0.25));
  });
  it('the noise stays in range and closes on itself; stronger wind is louder', () => {
    let s = 1;
    const n = pinkNoise(48000, () => (s = (s * 16807) % 2147483647) / 2147483647);
    expect(Math.max(...n.map(Math.abs))).toBeLessThan(1.5);
    expect(Math.abs(n[0]! - n[n.length - 1]!)).toBeLessThan(0.5);
    expect(windLoudness(1)).toBe(0);
    expect(windLoudness(12)).toBeGreaterThan(windLoudness(6));
  });
});
