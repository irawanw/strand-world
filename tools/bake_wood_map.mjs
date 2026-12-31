/* bake_wood_map.mjs - the real woods of a DEM window, from the Native Woodland Survey of Scotland.
 * Purpose: which wood type stands where, and how much of the ground its canopy covers, on the DEM grid.
 * Inputs: assets/dem/<window>.json (centre, span, n); the survey's open feature service (Scottish
 *   Forestry, Open Government Licence v3). Usage: node tools/bake_wood_map.mjs [leven]
 * Outputs: assets/wood/<window>.bin = run-length pairs [value, run - 1], row 0 = north, value =
 *   type << 4 | canopy tenths (0-10); type = config/habitat/woodMix.ts WOOD_TYPES index, 0 = open land.
 * Invariants: big woods are drawn first, so a small wood inside one wins; survey "open land" clears.
 * How to change safely: a new type needs a WOOD_TYPES row at the same index. */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { URLSearchParams } from 'node:url';

const win = process.argv[2] ?? 'leven';
const { centreLon, centreLat, spanM, n } = JSON.parse(readFileSync(`assets/dem/${win}.json`, 'utf8'));
const SERVICE = 'https://services9.arcgis.com/RCPJF8Z8BrfjscvL/arcgis/rest/services/Native_Woodland_Survey_of_Scotland/FeatureServer/0/query';
const M_PER_DEG = 111320, kx = M_PER_DEG * Math.cos((centreLat * Math.PI) / 180), cell = spanM / n;
const TYPES = [['Upland birchwood', 1], ['Wet woodland', 2], ['Upland mixed ashwood', 3], ['Lowland mixed', 3],
  ['Upland oakwood', 4], ['Native pinewood', 5]];
const PLANTATION = 6, UNKNOWN = 7;

const h = spanM / 2, box = [centreLon - h / kx, centreLat - h / M_PER_DEG, centreLon + h / kx, centreLat + h / M_PER_DEG];
const woods = [];
for (;;) {
  const q = new URLSearchParams({ where: '1=1', geometry: box.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
    outFields: 'TYPE,CANOPY_PCT,NATIVE_PCT,DOM_HABITA,HECTARES', f: 'geojson', resultOffset: String(woods.length), resultRecordCount: '1000' });
  const r = await (await fetch(`${SERVICE}?${q}`, { headers: { 'User-Agent': 'generic-client' } })).json();
  woods.push(...r.features);
  if (r.features.length < 1000) break;
}
woods.sort((a, b) => (b.properties.HECTARES ?? 0) - (a.properties.HECTARES ?? 0));

const map = new Uint8Array(n * n);
const px = ([lon, lat]) => [((lon - centreLon) * kx) / cell + n / 2, (-(lat - centreLat) * M_PER_DEG) / cell + n / 2];
/** Even-odd scanline fill at cell centres; holes are rings like any other. */
function fill(rings, value) {
  const ps = rings.map((r) => r.map(px)), ys = ps.flat().map((p) => p[1]);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(n - 1, Math.max(...ys)); y++) {
    const c = y + 0.5, xs = [];
    for (const r of ps) for (let i = 1; i < r.length; i++) {
      const [ax, ay] = r[i - 1], [bx, by] = r[i];
      if ((ay <= c) !== (by <= c)) xs.push(ax + ((c - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x < Math.min(n, xs[i + 1] - 0.5); x++) map[y * n + x] = value;
    }
  }
}
for (const { properties: p, geometry: g } of woods) {
  const name = p.DOM_HABITA ?? '', known = TYPES.find(([k]) => name.startsWith(k))?.[1];
  const type = p.TYPE === 'Open land habitat' ? 0 : known ?? (name === 'Non native' || (p.NATIVE_PCT ?? 0) < 40 ? PLANTATION : UNKNOWN);
  const value = type ? (type << 4) | Math.min(10, Math.round((p.CANOPY_PCT ?? 0) / 10)) : 0;
  for (const rings of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) fill(rings, value);
}
const out = [];
for (let i = 0; i < map.length;) {
  let run = 1;
  while (run < 256 && i + run < map.length && map[i + run] === map[i]) run++;
  out.push(map[i], run - 1); i += run;
}
mkdirSync('assets/wood', { recursive: true });
writeFileSync(`assets/wood/${win}.bin`, Uint8Array.from(out));
const share = new Array(8).fill(0); for (const v of map) share[v >> 4]++;
console.log(`${woods.length} woods -> assets/wood/${win}.bin ${out.length} bytes; cells per type ${share.join(' ')}`);
