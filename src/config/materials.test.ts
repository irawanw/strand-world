/* materials.test.ts - the ground table's invariants (R3 CP3.1).
 * What it pins, and why each one is a real risk:
 *  1. the packed manifest is EXACTLY the table, in order - `materialArrays.ts` throws at
 *     boot when it is not, so this catches it in Node instead of on a black plate;
 *  2. the REAL-only rows (config/materialsReal.ts) are appended and flagged, because a row
 *     that is merely un-flagged would move the live world;
 *  3. with the realism mode OFF the rule engine never places one of those rows, over a
 *     sweep of queries - the byte-identical-live claim, tested rather than asserted;
 *  4. with the mode ON each new row wins somewhere inside its band, so a band that was
 *     written wrong (or a preference that is too low) fails here instead of showing up as
 *     "the layer never wins" on a plate;
 *  5. every band is ordered and every number finite (Recipe N).
 * The manifest is derived data and gitignored: with no pack on disk the asset half of this
 * test is skipped, exactly as the runtime falls back to its stand-in arrays. */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { MATERIALS_LIVE_V1, MATERIALS_V1, type MaterialDef } from './materials';
import { MATERIALS_REAL_V1 } from './materialsReal';
import { MATERIAL_SLICE_IDS } from './materialVariants';
import { armReal } from './realism';
import { SPLAT_V1 } from './splat';
import { splatWeights, type SplatQuery } from '../world/materials/splat';

const ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST = path.join(ROOT, 'public/materials/manifest.json');

interface Manifest {
  readonly format: string;
  readonly layers: readonly { readonly id: string; readonly asset: string }[];
}

function readManifest(): Manifest | null {
  if (!existsSync(MANIFEST)) return null;
  return JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest;
}

/** One query per corner of the space the three new bands live in, plus the midpoints. */
function sweep(): SplatQuery[] {
  const slopes = [2, 12, 25, 30, 40, 60];
  const heights = [2, 400, 1300];
  const moistures = [0.05, 0.3, 0.55, 0.8, 0.95];
  const forests = [0, 0.2, 0.45, 0.7, 0.95];
  const out: SplatQuery[] = [];
  for (const slopeDeg of slopes) {
    for (const heightM of heights) {
      for (const moisture of moistures) {
        for (const forest of forests) {
          out.push({ slopeDeg, heightM, moisture, forest, curvature: 0 });
        }
      }
    }
  }
  return out;
}

const liveIds = new Set(MATERIALS_LIVE_V1.map((m) => m.id));
const realIds = new Set(MATERIALS_REAL_V1.map((m) => m.id));

afterEach(() => armReal(false));

describe('the ground material table', () => {
  it('packs exactly what the table lists, in table order', () => {
    const manifest = readManifest();
    if (!manifest) return; // no pack on disk: the runtime uses its stand-in arrays too
    // The manifest's first rows are the rule layers, then the variant scans
    // (config/materialVariants.ts): the loader asserts its own prefix the same way.
    const rule = MATERIALS_V1.map((m) => m.id);
    expect(manifest.layers.slice(0, rule.length).map((l) => l.id)).toEqual(rule);
    expect(manifest.layers.slice(0, rule.length).map((l) => l.asset)).toEqual(
      MATERIALS_V1.map((m) => m.asset),
    );
    expect(manifest.layers.length).toBe(MATERIAL_SLICE_IDS.length);
    expect(manifest.layers.map((l) => l.id)).toEqual([...MATERIAL_SLICE_IDS]);
  });

  it('appends the REAL-only rows after the live ones, flagged, live rows unflagged', () => {
    expect(MATERIALS_V1.length).toBe(MATERIALS_LIVE_V1.length + MATERIALS_REAL_V1.length);
    expect(MATERIALS_V1.slice(MATERIALS_LIVE_V1.length).map((m) => m.id)).toEqual(
      MATERIALS_REAL_V1.map((m) => m.id),
    );
    for (const row of MATERIALS_REAL_V1) expect(row.rule.realOnly, row.id).toBe(true);
    for (const row of MATERIALS_LIVE_V1) expect(row.rule.realOnly, row.id).toBeUndefined();
    // one scan per id: two rows on the same photo would tile the same motif twice
    const assets = MATERIALS_LIVE_V1.map((m) => m.asset);
    for (const row of MATERIALS_REAL_V1) expect(assets, row.asset).not.toContain(row.asset);
  });

  it('names the three CP3.1 layers with the ASSETS.md 3 tilings', () => {
    const tile = Object.fromEntries(MATERIALS_REAL_V1.map((m) => [m.id, m.tileM]));
    expect(tile).toEqual({ meadow_thatch: 1.6, forest_litter: 2.0, scree: 2.5 });
  });

  it('never places a REAL-only row while the realism mode is off', () => {
    armReal(false);
    for (const q of sweep()) {
      for (const w of splatWeights(q, SPLAT_V1)) {
        expect(liveIds.has(MATERIALS_V1[w.layer]!.id), `${MATERIALS_V1[w.layer]!.id} at ${JSON.stringify(q)}`).toBe(
          true,
        );
      }
    }
  });

  it('places each REAL-only row inside its own band once the mode is on', () => {
    armReal(true);
    const wins = new Map<string, SplatQuery>();
    for (const q of sweep()) {
      const top = splatWeights(q, SPLAT_V1)[0];
      if (!top) continue;
      const id = MATERIALS_V1[top.layer]!.id;
      if (realIds.has(id) && !wins.has(id)) wins.set(id, q);
    }
    for (const row of MATERIALS_REAL_V1) {
      const at = wins.get(row.id);
      expect(at, `${row.id} never wins a query - widen its band or its preference`).toBeDefined();
    }
    // and each one is placed where the brief put it, not just somewhere
    const thatch = wins.get('meadow_thatch')!;
    expect(thatch.slopeDeg).toBeLessThan(29);
    const litter = wins.get('forest_litter')!;
    expect(litter.forest).toBeGreaterThan(0.34);
    const scree = wins.get('scree')!;
    expect(scree.moisture).toBeLessThan(0.4);
  });

  it('has ordered, finite bands on every row', () => {
    const rows: readonly MaterialDef[] = [...MATERIALS_V1];
    for (const row of rows) {
      expect(Number.isFinite(row.tileM) && row.tileM > 0, `${row.id} tileM`).toBe(true);
      expect(Number.isFinite(row.heightBlend), `${row.id} heightBlend`).toBe(true);
      for (const tint of row.tint) expect(tint).toBeGreaterThanOrEqual(0);
      for (const tint of row.scanAlbedo) expect(Number.isFinite(tint), `${row.id} scanAlbedo`).toBe(true);
      for (const band of [row.rule.slopeDeg, row.rule.heightM, row.rule.moisture, row.rule.curvature]) {
        expect(band[0], `${row.id} band floor`).toBeLessThanOrEqual(band[1]);
        for (const v of band) expect(Number.isFinite(v) || v === Infinity, `${row.id} band bound`).toBe(true);
      }
      expect(row.rule.forestMin).toBeGreaterThanOrEqual(0);
    }
  });
});
