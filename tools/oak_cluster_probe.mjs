#!/usr/bin/env node
/* oak_cluster_probe.mjs - OAK3-N1 debug: print marker acceptance and growth stats for the
 * clustered marker field, without any browser. Read-only; how to use:
 * node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_cluster_probe.mjs [seed]
 */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { sampleMarkers } from '../src/render/veg/tree/budEnv.ts';
import { clusterCentres } from '../src/render/veg/tree/grow.ts';

const seed = Number(process.argv[2] ?? 1);
const row = SOTM_ROW_V1;
const r = growTo(row, seed);
console.log('row clumps', JSON.stringify(row.clumps), 'markersFull', row.markersFull);
console.log('grown: metamers', r.sk.m.length, 'limbs', r.stats.limbCount, 'leaves?', r.sk.m.filter((m) => m.main < 0).length);
const c0 = row.clumps ? clusterCentres(seed, row.envelope, row.clumps.count) : undefined;
for (const y of [1, 10, 20, 40]) {
  const scale = Math.min(1, y / row.years);
  const c = c0 ? Float32Array.from(c0, (v) => v * scale) : undefined;
  const hw = (yy) => {
    const H = row.envelope.heightM, base = row.envelope.splitFrac * H;
    const wide = base + (H - base) * row.envelope.widestAtFrac;
    if (yy < base || yy > H) return 0;
    return yy <= wide ? (row.envelope.widestFrac * H) / 2 : (row.envelope.topSpanFrac * H) / 2;
  };
  const f = { count: Math.max(24, Math.round(row.markersFull * scale * scale)), y0: 0, y1: row.envelope.heightM * scale,
    halfWidthAt: (yy) => scale * hw(yy / scale), shellShare: row.shellShare, shellFrac: row.shellFrac,
    maxTries: row.maxTries, clusters: c ? { centres: c, sigmaM: row.clumps.sigmaM * scale } : undefined,
    overshoot: row.clumps?.overshoot };
  const m = sampleMarkers(f, seed + y);
  console.log(`year ${y}: wanted ${f.count}, got ${m.length / 3}`);
}
