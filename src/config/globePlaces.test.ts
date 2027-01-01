/* globePlaces.test.ts - the plain link, the page and the globe agree on where the game starts. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { placeFromQuery } from '../world/earth/place';
import { addressOf, GLOBE_PLACES } from './globePlaces';

it('index.html opens at the start place, and every address leads back to its place', () => {
  const start = GLOBE_PLACES.filter((p) => p.start), named = /q\.set\('at', '([^']+)'\)/.exec(readFileSync('index.html', 'utf8'))?.[1];
  expect(start.length).toBe(1);
  expect(placeFromQuery(`?at=${named}`)).toEqual({ lat: start[0]!.lat, lon: start[0]!.lon });
  for (const p of GLOBE_PLACES) {
    const at = placeFromQuery(addressOf(p));
    if (p.start || p.home) expect(at).toBeNull();
    else expect([at!.lat, at!.lon]).toEqual([expect.closeTo(p.lat, 3), expect.closeTo(p.lon, 3)]);
  }
});
