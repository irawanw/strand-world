/* oceanSim.test.ts - the PO1 wind convention, the one place the vendored sea can
 * silently disagree with our world.
 *
 * Our headings are meteorological: WIND_V1.dirDeg is the direction the wind blows
 * TOWARD, degrees from north (-Z) clockwise toward east (+X), because that is what the
 * compass shows and what world/wind.ts advects with - its `baseDir` returns the unit
 * vector (sin h, -cos h). The sim's init shader takes ONE angle, `theta = atan2(k.y,
 * k.x)` - the wave-vector direction measured from +X toward +Z - and its directional
 * lobe peaks exactly at that angle, so the energy travels along (cos theta, sin theta)
 * (deep water: group velocity is parallel to k). Crest travel must equal the wind
 * heading, so theta = h - 90.
 *
 * The tests below rebuild that chain from the physics rather than reading the code:
 * take the heading vector, ask what wave vector points along it, compare. A future
 * "fix" that mirrors or quarter-turns the sea - the two ways this file gets it wrong -
 * fails here, and the source's own default pair (their 20 deg == our heading 110)
 * stays equivalent.
 */
import { describe, expect, it } from 'vitest';
import { angleDeltaDeg, fftWindDirectionDeg } from './oceanSim';

const DEG = 180 / Math.PI;

/** Independent reference: the heading unit vector (world/wind.ts baseDir), then the
 * angle of that same direction in the sim's frame (from +X toward +Z). */
function thetaDegFromHeading(headingTowardDeg: number): number {
  const h = headingTowardDeg / DEG;
  return Math.atan2(-Math.cos(h), Math.sin(h)) * DEG;
}

/** Wrap to (-180, 180], the range the facade promises. */
function wrapDeg(d: number): number {
  let x = d % 360;
  if (x <= -180) x += 360;
  if (x > 180) x -= 360;
  return x;
}

describe('fftWindDirectionDeg', () => {
  it('matches the wave vector that points along the wind heading', () => {
    for (let deg = -720; deg <= 720; deg += 5) {
      const got = fftWindDirectionDeg(deg);
      expect(got).toBeCloseTo(wrapDeg(thetaDegFromHeading(deg)), 9);
      expect(got).toBeGreaterThan(-180.0001);
      expect(got).toBeLessThanOrEqual(180.0001);
    }
  });

  it('makes the crests travel where the wind blows, in world XZ', () => {
    for (let deg = 0; deg < 360; deg += 7.5) {
      const h = deg / DEG;
      const theta = fftWindDirectionDeg(deg) / DEG;
      // (cos theta, sin theta) is the crest travel direction in (x, z); it must be
      // the wind heading vector (sin h, -cos h) to the last bit of precision.
      expect(Math.cos(theta)).toBeCloseTo(Math.sin(h), 12);
      expect(Math.sin(theta)).toBeCloseTo(-Math.cos(h), 12);
    }
  });

  it('maps the cardinal headings to the four quadrant edges', () => {
    expect(fftWindDirectionDeg(0)).toBeCloseTo(-90, 9); // toward north  (-Z)
    expect(fftWindDirectionDeg(90)).toBeCloseTo(0, 9); // toward east   (+X)
    expect(fftWindDirectionDeg(180)).toBeCloseTo(90, 9); // toward south  (+Z)
    expect(fftWindDirectionDeg(270)).toBeCloseTo(180, 9); // toward west   (-X)
  });

  it('keeps the source default and our default the same sea state', () => {
    // ultra-water ships windDirectionDeg 20 (its wave-vector frame); in our
    // blows-toward frame that is a heading of 110 deg. If this pair ever stops
    // matching, the port has rotated the sea relative to the demo it was tuned in.
    expect(fftWindDirectionDeg(110)).toBeCloseTo(20, 9);
    expect(fftWindDirectionDeg(75)).toBeCloseTo(-15, 9); // their swell default
  });

  it('is invariant to full turns, so a GUI drag cannot jump the sea', () => {
    expect(fftWindDirectionDeg(245)).toBeCloseTo(fftWindDirectionDeg(245 + 360), 9);
    expect(fftWindDirectionDeg(245)).toBeCloseTo(fftWindDirectionDeg(245 - 720), 9);
  });

  it('wraps a heading far past one turn instead of overflowing the lobe', () => {
    // A GUI slider or a `?winddir=` pin can hand us anything; the angle must still
    // land inside the range the sim's cos(0.5 * (theta - a.y)) term expects.
    for (const deg of [1e6, -1e6, 3600.5, -719.25]) {
      const got = fftWindDirectionDeg(deg);
      expect(Number.isFinite(got)).toBe(true);
      expect(got).toBeGreaterThan(-180.0001);
      expect(got).toBeLessThanOrEqual(180.0001);
    }
  });
});

describe('angleDeltaDeg', () => {
  it('measures the smaller turn across the seam', () => {
    expect(angleDeltaDeg(179, -179)).toBeCloseTo(2, 9);
    expect(angleDeltaDeg(-179, 179)).toBeCloseTo(2, 9);
    expect(angleDeltaDeg(10, 190)).toBeCloseTo(180, 9);
    expect(angleDeltaDeg(45, 45)).toBe(0);
  });

  it('is what makes a wind-heading change cheap or expensive', () => {
    // The facade re-bakes only when this passes reSpectrumMinDeg, so a slider dragged
    // across +-180 must not read as a 358 deg turn and re-bake every frame.
    expect(angleDeltaDeg(179.5, -179.5)).toBeLessThan(2);
    expect(angleDeltaDeg(90, 91)).toBeCloseTo(1, 9);
  });
});
