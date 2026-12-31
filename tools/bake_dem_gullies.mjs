/* bake_dem_gullies.mjs - run the gully step of the DEM load ahead of time and write the finished grid.
 * Purpose (user 12-30, "gullies should cost nothing, it is just reforming the terrain"):
 * bakeGullies (src/world/dem/demMap.ts) takes ~1.1 s on the main thread. The deploy runs
 * it once instead; the file keeps its size and carries the GUL1 mark, so the game skips it.
 * Usage: node tools/bake_dem_gullies.mjs <in.bin> <out.bin>
 * Invariants: calls the game's own function, so baked and unbaked worlds are identical;
 * an input that is already baked is refused.
 * How to change safely: nothing here has tuning; edit config/ground/erosion.ts. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: bake_dem_gullies.mjs <in.bin> <out.bin>');
const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } });
try {
  const { bakeGullies } = await server.ssrLoadModule('/src/world/dem/demMap.ts');
  const b = readFileSync(input);
  const raw = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const out = bakeGullies(raw);
  if (out === raw) throw new Error(`${input} is already baked`);
  writeFileSync(output, Buffer.from(out));
  console.log(`baked ${output}: ${raw.byteLength} -> ${out.byteLength} bytes`);
} finally {
  await server.close();
}
