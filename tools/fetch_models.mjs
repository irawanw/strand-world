#!/usr/bin/env node
/* fetch_models.mjs - download and decimate the CC0 scanned ROCKS (PV-a).
 *
 * Purpose: fill `public/models/rocks/` with what the scatter renderer draws:
 *   - `rocks_lod0.glb` / `rocks_lod1.glb`: one GLB per LOD, each holding every
 *     individual rock as its own named node (Poly Haven ships a "set" as one
 *     file with N rocks in it, which is exactly the variety we want), geometry
 *     only - POSITION/NORMAL/TEXCOORD_0 + indices, no embedded textures, so the
 *     two LODs share one copy of each map;
 *   - `<asset>_diff.jpg` / `_nor.jpg` / `_arm.jpg`: the 1K Poly Haven maps
 *     (sRGB albedo, OpenGL tangent normal, AO/roughness/metallic in R/G/B);
 *   - `manifest.json`: per rock { name, asset, tris, heightM, radiusM }. The
 *     renderer reads ONLY this file plus the two GLBs, so the manifest is the
 *     contract between this tool and src/render/scatter/.
 * Why decimated: the scans are 23k-124k triangles. Instanced ground cover at
 * 350 m cannot spend that, so LOD0 is cut to `lod0Tris` and LOD1 to `lod1Tris`
 * with meshoptimizer's QEF simplifier run in `Permissive` mode (see `decimate`),
 * welded first so the simplifier sees shared vertices. The 1K normal map carries
 * the surface detail the triangles lose.
 * Inputs: the MODELS table below (asset id + sha256 per downloaded file) and the
 * Poly Haven API for the file URLs. Flags: `--only=id,id`, `--force` (redo the
 * GLBs even if they exist), `--repin` (accept new hashes and print the table).
 * Outputs: the files above, plus a marker-delimited section in
 * `assets/LICENSES.md` (the AGENTS licence record). `assets/raw/models/<id>/`
 * holds the downloads (gitignored); `public/models/` is DERIVED and gitignored,
 * like `public/materials/`, and ships inside dist/.
 * Invariants: the run is a pure function of the pin table, so a rebuild a year
 * from now gets the same rocks; every downloaded byte is checked against its
 * sha256 (a mismatch is a hard error, `--repin` prints the new hash); rock
 * geometry is re-centred on its XZ bbox centre with its lowest vertex at y = 0,
 * which is what makes the instance transform's sink work (see scatter.ts).
 * How to change safely: to add a rock, add a row to MODELS, run with --repin,
 * paste the printed table back, then re-run `npm run shots`. Triangle targets
 * live in src/config/scatter.ts (the manifest just reports what came out). */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { MeshoptSimplifier } from 'meshoptimizer';
import { buildGlb, extractRock, stripMaterial } from './lib/modelBuild.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'assets', 'raw', 'models');
const OUT = path.join(ROOT, 'public', 'models', 'rocks');

const PH = {
  api: 'https://api.polyhaven.com/files/',
  author: 'Poly Haven (polyhaven.com)',
  license: 'CC0 1.0 Universal',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  /** The scatter draws at most ~30 m of rock; 1K is enough for that and costs
   * 3 MB per set instead of 30. */
  resolution: '1k'
};

/** Decimation targets, per rock (mirrored in src/config/scatter.ts docs). */
const LOD0_TRIS = 2500;
const LOD1_TRIS = 400;

/** The pinned rock sets (TERRAIN_GUIDE section 16 item 6): dark, mossy, lichen
 * stone - nothing desert/sandstone. `sha256` keys are the downloaded file names.
 *
 * Colour measured on the 1K diffuse maps (tools/measure_rock_colour.mjs;
 * warmth = (mean r - mean b) / mean luma, sRGB): rock_moss_set_01 0.58,
 * rock_moss_set_02 0.28, boulder_01 0.41, rock_07 0.48, stone_01 0.60.
 * Poly Haven's whole CC0 rock-model catalogue (37 assets, checked 10-30) has NO
 * individual-rock set that reads neutral grey: the `coast_*` sets are warm too
 * (0.26-0.46) and ship as one 20-45 m shoreline mesh of 750 k tris, the greyest
 * thing there (`moon_rock_01`, 0.14) is ONE 21 cm pebble in four LOD variants,
 * and the `namaqualand_*` set the brief names is Karoo quartzite - the desert
 * sandstone the same item rules out. So the warm scans stay, and
 * shaders/scatter.frag.glsl takes them halfway to their own luma.
 * `stone_01` is dropped in PV-a2: a 0.15 x 0.07 m chip, the warmest map in the
 * pack, and under the 0.25 m crumb floor at every scale the pack can pick. */
const MODELS = [
  {
    id: 'rock_moss_set_01',
    sha256: {
      'rock_moss_set_01_1k.gltf': 'c36675aca9c6b2be7785c2534cf413b03ec82a5a2a5407a2b1c0cdb0346c9727',
      'rock_moss_set_01.bin': 'de8360e6175879aaf02c171911069cf5f1852547f9ca7f10e440085dbcc3315e',
      'rock_moss_set_01_diff_1k.jpg': '40cea65d8aa4ee73a93b04af19963834d061eee9779c3fc2c1cba76eef812ccc',
      'rock_moss_set_01_nor_gl_1k.jpg': 'eb4aad3f207f1dc5b624d74ae240372171626a66912bd71adf7bd3e518181d6e',
      'rock_moss_set_01_arm_1k.jpg': 'd4d78febf5c27ab3df6f573b5881badd89ac584f09e89e0f6039c2ed6be8dc3b'
    }
  },
  {
    id: 'rock_moss_set_02',
    sha256: {
      'rock_moss_set_02_1k.gltf': 'c3b992a7622e94f7d8da97a47277a2a5177a513af0312a127ec908d4056c97db',
      'rock_moss_set_02.bin': '2df9d8eaaca4207529b0f613d4886d3962d0b9ffc0cdfd2bc4bf35dbcd391cb5',
      'rock_moss_set_02_diff_1k.jpg': '91dd2cc77d5198b067d77e5bdb3fa8ee7b8950aeff5aec2c1ccaddb76dcca481',
      'rock_moss_set_02_nor_gl_1k.jpg': 'dd2503789089fb72ef469efd14364d393e769c0de8781a251475cac7e0b6f51d',
      'rock_moss_set_02_arm_1k.jpg': 'ec9a95c3174ad8f9efcafc965d441c8ac649bbae38d0f4958435e237d8f0d78d'
    }
  },
  {
    id: 'boulder_01',
    sha256: {
      'boulder_01_1k.gltf': '51487934db898b4c24072780a451e34eca5c02e3ada24a62bbc600bbc4019e92',
      'boulder_01.bin': '7f5b06503d62bd95bfe9c6b8a354a5cc8ff04a4d271a8cf87a3e3125db4232d7',
      'boulder_01_diff_1k.jpg': 'c38f0e918f6dc16b8d386ba3cdd89805c78320c119a1ceec85856f82b09a65b8',
      'boulder_01_nor_gl_1k.jpg': '0810cf6e89d89bb6eb065b4d2e2855288f5dcbd2c15c6e40ab90d462021b50aa',
      'boulder_01_arm_1k.jpg': 'c57187c5746b6be913fa53846cb44ff78743e7ca5000f131c9627b99563c2b87'
    }
  },
  {
    id: 'rock_07',
    sha256: {
      'rock_07_1k.gltf': 'efcc2dcaa133ff8ad5c865dc2135772e8f5dbc83fa38db2ee2cf25382436b6e6',
      'rock_07.bin': 'e4a532a6d6cf4a08c288f501b790f32cba0528136a29959ce774c3cd39369e7e',
      'rock_07_diff_1k.jpg': '8ff1965aa1664cc4abcc0131c44ee2b97ab14d6e131d7a51429ff261eeb101c8',
      'rock_07_nor_gl_1k.jpg': '57cb2210951aeb376164fce5f7c65f03e5599def04873b56cad0f173c275d78d',
      'rock_07_arm_1k.jpg': '1ed76e9a8542c76bdc6b7b018720ae1f52cd75d9f5ae719f613de3f5032cf4da'
    }
  }
];

const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const force = args.includes('--force');
const repin = args.includes('--repin');

/** GET -> Buffer, with the sha256 pin check that makes the table meaningful. */
async function get(url, file, pin) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusMessage} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const sha = createHash('sha256').update(buf).digest('hex');
  if (pin && pin !== sha) {
    if (!repin) {
      throw new Error(
        `sha256 mismatch for ${file}\n  pinned ${pin}\n  got    ${sha}\n` +
          `upstream re-encoded the file: check it, then re-run with --repin and paste the table.`
      );
    }
    process.stdout.write(`  REPIN ${file} ${sha}\n`);
  }
  return { buf, sha };
}

async function download(asset) {
  const dir = path.join(RAW, asset.id);
  fs.mkdirSync(dir, { recursive: true });
  const api = await (await fetch(PH.api + asset.id)).json();
  const res = PH.resolution;
  /** The gltf is a JSON plus a resolution-independent .bin beside it; the API's
   * `include` list names it (it is NOT the gltf's own basename). */
  const gltfUrl = api.gltf[res].gltf.url;
  const base = gltfUrl.slice(0, gltfUrl.lastIndexOf('/'));
  const binKey = Object.keys(api.gltf[res].gltf.include ?? {}).find((k) => k.endsWith('.bin'));
  if (!binKey) throw new Error(`${asset.id}: the ${res} gltf ships no .bin in its include list`);
  const binName = binKey.slice(binKey.lastIndexOf('/') + 1);
  const urls = {
    [`${asset.id}_${res}.gltf`]: gltfUrl,
    [binName]: `${base}/${binName}`,
    [`${asset.id}_diff_${res}.jpg`]: api.Diffuse[res].jpg.url,
    [`${asset.id}_nor_gl_${res}.jpg`]: api.nor_gl[res].jpg.url,
    [`${asset.id}_arm_${res}.jpg`]: api.arm[res].jpg.url
  };
  const sha = {};
  for (const [file, url] of Object.entries(urls)) {
    const dest = path.join(dir, file);
    if (fs.existsSync(dest) && !force) {
      sha[file] = createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
      process.stdout.write(`  cached ${file}\n`);
      continue;
    }
    const r = await get(url, file, asset.sha256[file]);
    fs.writeFileSync(dest, r.buf);
    sha[file] = r.sha;
    process.stdout.write(`  got ${file} (${(r.buf.length / 1024) | 0} KiB)\n`);
  }
  return { dir, sha, binName };
}

function writeLicenceSection(assets) {
  const file = path.join(ROOT, 'assets', 'LICENSES.md');
  const BEGIN = '<!-- fetch_models:begin -->';
  const END = '<!-- fetch_models:end -->';
  const body = [
    BEGIN,
    '',
    `## Scanned rocks, instanced ground cover (PV-a) - ${PH.author}`,
    '',
    `Licence: ${PH.license} (${PH.licenseUrl}). Source:`,
    `[Poly Haven models](https://polyhaven.com/models), ${PH.resolution} glTF meshes`,
    'plus `Diffuse` (sRGB albedo), `nor_gl` (OpenGL +Y tangent normal) and `arm`',
    '(AO/roughness/metallic in R/G/B). `tools/fetch_models.mjs` decimates each',
    'rock to two LODs and writes the derived, gitignored `public/models/rocks/`',
    '(GLB + JPG + manifest.json), which ships inside `dist/`.',
    '',
    '| Poly Haven asset | source page | rocks kept | sha256 (gltf / bin / Diffuse / nor_gl / arm) |',
    '|---|---|---|---|',
    ...assets.map((a) => {
      const keys = Object.keys(a.sha);
      const pin = (needle) => String(a.sha[keys.find((k) => k.includes(needle))] ?? '').slice(0, 12);
      const pins = ['_1k.gltf', '.bin', '_diff_1k', '_nor_gl_1k', '_arm_1k']
        .map((k) => `${k.replace(/[._1k]/g, '')} ${pin(k)}…`)
        .join('<br>');
      return `| ${a.id} | <https://polyhaven.com/a/${a.id}> | ${a.rocks} | ${pins} |`;
    }),
    END,
    ''
  ].join('\n');
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const i = prev.indexOf(BEGIN);
  const j = prev.indexOf(END);
  const next =
    i >= 0 && j > i
      ? prev.slice(0, i) + body + prev.slice(j + END.length + 1)
      : prev.replace(/\s*$/, '\n\n') + body;
  fs.writeFileSync(file, next);
}

fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
await MeshoptSimplifier.ready;

const chosen = only.length ? MODELS.filter((m) => only.includes(m.id)) : MODELS;
const rocks = [];
const licenceAssets = [];
const newPins = [];
for (const asset of chosen) {
  process.stdout.write(`${asset.id} <- polyhaven/${asset.id}\n`);
  const { dir, sha } = await download(asset);
  newPins.push({ id: asset.id, sha256: sha });
  const geomPath = stripMaterial(path.join(dir, `${asset.id}_${PH.resolution}.gltf`));
  const io = new NodeIO();
  const doc = await io.read(geomPath);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const nodes = scene.listChildren().filter((c) => c.getMesh());
  for (const node of nodes) {
    const rock = extractRock(node);
    if (rock) rocks.push({ ...rock, asset: asset.id });
  }
  licenceAssets.push({ id: asset.id, sha, rocks: nodes.length });
  process.stdout.write(`  ${nodes.length} rocks\n`);
}

const glbPath = path.join(OUT, `rocks_lod${0}.glb`);
if (force || !fs.existsSync(glbPath) || !fs.existsSync(path.join(OUT, 'rocks_lod1.glb'))) {
  const s0 = await buildGlb(path.join(OUT, 'rocks_lod0.glb'), rocks, LOD0_TRIS);
  const s1 = await buildGlb(path.join(OUT, 'rocks_lod1.glb'), rocks, LOD1_TRIS);
  const tris = new Map(s0.map((s) => [s.name, s.tris]));
  const tris1 = new Map(s1.map((s) => [s.name, s.tris]));
  const manifest = {
    resolution: PH.resolution,
    lod0: 'rocks_lod0.glb',
    lod1: 'rocks_lod1.glb',
    source: `https://polyhaven.com/models (${PH.license})`,
    models: rocks.map((r) => ({
      name: r.name,
      asset: r.asset,
      tris0: Math.round(tris.get(r.name) ?? 0),
      tris1: Math.round(tris1.get(r.name) ?? 0),
      heightM: Math.round(r.heightM * 1000) / 1000,
      radiusM: Math.round(r.radiusM * 1000) / 1000,
      albedo: `${r.asset}_diff_${PH.resolution}.jpg`,
      normal: `${r.asset}_nor_gl_${PH.resolution}.jpg`,
      arm: `${r.asset}_arm_${PH.resolution}.jpg`
    }))
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

for (const asset of chosen) {
  const dir = path.join(RAW, asset.id);
  for (const map of ['diff', 'nor_gl', 'arm']) {
    const f = `${asset.id}_${map}_${PH.resolution}.jpg`;
    const dest = path.join(OUT, f);
    if (force || !fs.existsSync(dest)) fs.copyFileSync(path.join(dir, f), dest);
  }
}

writeLicenceSection(licenceAssets);
process.stdout.write(
  `\nmodels in public/models/rocks: ${rocks.length} rocks, ` +
    `${fs.readdirSync(OUT).length} files\n`
);
if (repin) {
  process.stdout.write('\n// paste into MODELS:\n');
  for (const p of newPins) process.stdout.write(JSON.stringify(p, null, 2) + ',\n');
}
