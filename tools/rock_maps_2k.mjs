/* rock_maps_2k.mjs - swaps the 1K maps of the shared rock sets for the 2K originals (Poly Haven, CC0).
 * Purpose (user 12-31: "texture as hd as possible"): one atlas serves 6-7 rocks, so 1K is 6-15 mm a texel.
 * Run after tools/fetch_models.mjs, from the repo root. Downloads are checked against the md5 Poly Haven's
 * API publishes; the manifest rows of each set then name the 2K files. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const DIR = 'public/models/rocks', H = { headers: { 'User-Agent': 'generic-client' } };
const file = path.join(DIR, 'manifest.json'), manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
await Promise.all(['rock_moss_set_01', 'rock_moss_set_02'].map(async (id) => {
  const api = await (await fetch(`https://api.polyhaven.com/files/${id}`, H)).json();
  await Promise.all([['albedo', 'Diffuse', 'diff'], ['normal', 'nor_gl', 'nor_gl'], ['arm', 'arm', 'arm']].map(async ([key, src, tag]) => {
    const f = api[src]['2k'].jpg, name = `${id}_${tag}_2k.jpg`, buf = Buffer.from(await (await fetch(f.url, H)).arrayBuffer());
    if (createHash('md5').update(buf).digest('hex') !== f.md5) throw new Error(`${name}: checksum mismatch`);
    fs.writeFileSync(path.join(DIR, name), buf);
    for (const m of manifest.models) if (m.asset === id) m[key] = name;
    console.log(name, (buf.length / 1024).toFixed(0), 'KB');
  }));
}));
fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
