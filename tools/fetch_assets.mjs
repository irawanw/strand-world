#!/usr/bin/env node
/* fetch_assets.mjs - download the CC0 ground-material sets.
 *
 * Purpose: fill `assets/raw/<material id>/` with the five maps the packer needs
 * (color, normalGL, roughness, displacement, ao) and (re)write `assets/LICENSES.md`,
 * which is the licence record AGENTS demands. TWO sources, because the Poly Haven scan
 * (TERRAIN_GUIDE section 11) moved the ground to Poly Haven 2K scans:
 *   - `PH` (Poly Haven, 2K JPG: Diffuse, nor_gl, arm, Displacement) for the seven
 *     scanned sets. `arm.jpg` is AO/Roughness/Metallic in R/G/B, so roughness.png
 *     is channel G and ao.png is channel R; the four maps are normalised into the
 *     five PNG names the packer already reads, so ONE packer serves both sources.
 *   - `SOURCE` (ambientCG, 1K PNG zip) for what the scan did not cover (snow).
 * Inputs: none (the tables below are the pin list: asset id + sha256 per file);
 * flags `--only=id,id`, `--force` (re-extract even if the maps are there) and
 * `--repin` (accept a new hash and print the line to paste into the table).
 * Outputs: `assets/raw/<id>/{color,normal,roughness,displacement,ao}.png` (plus
 * `assets/raw/<id>/src/*.jpg` for the Poly Haven originals),
 * `assets/raw/manifest.json` (file -> sha256 + bytes, for reproducible packs),
 * `assets/LICENSES.md`.
 * Invariants: assets/raw/ is gitignored, so this file is the ONLY way to get them -
 * it must stay a pure function of the tables below, INCLUDING the sha256 pins,
 * which are what make "the same table" mean "the same pixels" a year from now.
 * Never edit a downloaded map by hand: fix the packer instead.
 * How to change safely: to swap a material, change its row (asset + sha256) in the
 * right table, re-run, then re-run tools/pack_materials.mjs; the layer ORDER comes
 * from src/config/materials.ts (MATERIALS_V1) and the packer asserts the match, so
 * adding a material means editing both lists in the same commit.
 * Usage: node tools/fetch_assets.mjs [--only=grass_ground,rock] [--force] [--repin] */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'assets', 'raw');

/** ambientCG ships CC0 ("CC0 1.0 Universal", https://creativecommons.org/publicdomain/zero/1.0/).
 * `asset` is their pinned asset id; the zip name is derived, so a rename upstream
 * shows up as a 404 here rather than a silent substitution. */
const SOURCE = {
  host: 'https://ambientcg.com',
  author: 'ambientCG (Markus Jakob / "struffel")',
  license: 'CC0 1.0 Universal',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  archive: '1K-PNG',
  /** our material id -> their asset id + the sha256 of the pinned archive. The
   * order is the texture-array layer order and MUST equal src/config/materials.ts
   * MATERIALS_V1. A hash mismatch is a hard error: an upstream re-encode must be
   * looked at and re-pinned, never silently swallowed (the packed set and the
   * committed licences would no longer describe what shipped). `--repin` prints
   * the new hash for a set so re-pinning is one copy-paste. */
  sets: [
    // (TERRAIN_GUIDE section 11) moved the seven ground sets to Poly Haven 2K
    // scans (the `PH` table below), because the ambientCG 1K set box-filtered to a
    // 512 px atlas gives the "Roblox" look. Snow stays here:
    // Poly Haven has no snow set in the scan list, and the snowline is above every
    // close-up the gate poses look at.
    { id: 'snow', asset: 'Snow001', sha256: '41e2c9f4930ba174343fa89fc13affa100eebf1c672f4588d0d27c9b23b1de13' }
  ],
  /** our map name -> the suffix in their zip. NormalGL (OpenGL +Y), because that
   * is what three.js reads; NormalDX would light every bump inverted. Only
   * `color` and `normal` ship in every set (Gravel001 has neither Roughness nor
   * AmbientOcclusion), so the rest are optional: the manifest records what a set
   * actually carried and the packer falls back to the config's constant
   * roughness and a neutral AO. */
  maps: {
    color: 'Color',
    normal: 'NormalGL',
    roughness: 'Roughness',
    displacement: 'Displacement',
    ao: 'AmbientOcclusion'
  },
  required: ['color', 'normal']
};

/** Poly Haven (polyhaven.com) ships CC0 2K scans as four JPGs: `Diffuse` (sRGB
 * albedo), `nor_gl` (tangent normal, OpenGL +Y), `arm` (AO in R, roughness in G,
 * metallic in B) and `Displacement` (the height ramp). The scanned sets, because section
 * 11 names these scans as the ones that must replace the 512 px atlas, and the POC
 * at https://strand.example.com/poc/ is built from four of them.
 * `sha256` pins each downloaded JPG, same rule as the ambientCG archives: a hash
 * mismatch is a hard error, `--repin` prints the new one. */
const PH = {
  api: 'https://api.polyhaven.com/files/',
  author: 'Poly Haven (polyhaven.com)',
  license: 'CC0 1.0 Universal',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  resolution: '2k',
  /** their map -> our map name; `arm` splits into two of ours (see `splits`). */
  maps: { Diffuse: 'color', nor_gl: 'normal', Displacement: 'displacement' },
  /** arm.jpg channels: Poly Haven's ARM order is AO, Roughness, Metallic. */
  splits: { ao: { from: 'arm', channel: 0 }, roughness: { from: 'arm', channel: 1 } },
  required: ['color', 'normal', 'roughness', 'displacement', 'ao'],
  sets: [
    { id: 'grass_ground', asset: 'sparse_grass', sha256: { Diffuse: '3b655de96161164bf2324e136b3409ad8417c9f94750bc008e9c93ee507c2fac', nor_gl: '5539a5913653a106a4e8a699a1d288f0b41907775b5fb36156ef5be2e937718b', arm: 'f498dcdbfd1c29b6c36232fc56e69d467be7d6d1d180d2a294138d9c725d6b66', Displacement: '84301f04bb98bb87a2101bd6923142d17d070a97227f01c55aa3a383ec823297' } },
    { id: 'forest_floor', asset: 'mossy_rock', sha256: { Diffuse: '98ecbd1d19953433f5909b79958992b1da2b45addbee772d1d4c27287f368499', nor_gl: '78c05b52eb78617fcce4fde7a9ac4872a9725fb2d13aff33248cbdb9c6330563', arm: 'fa508677559b4848a514a91428917a1545ef16d303fba2931e0c0abbbb32309d', Displacement: 'cc9a0ef96a0912c93fc8447f9a702a00fe3c442c36ed5999dbac5f7013ac5dde' } },
    { id: 'dirt', asset: 'stony_dirt_path', sha256: { Diffuse: '9c35b98628c17382b3a494ae15f17f95410edcaaac2e5922e50e5878f98d4a20', nor_gl: '6e0ee32808d6ae091cbfb23f6024ab4c7148495d23ae0baf39d0e7ee1f3269d9', arm: '6b8dcf5c01623d83a0e4902e398367c0cd37193aba4593007d7201606959bd00', Displacement: '27cc3a009eeead0489283589fa92744f3153440a10ec1caa69135d252dc395c3' } },
    { id: 'gravel', asset: 'gravel_ground_01', sha256: { Diffuse: 'b626c16301208b67eba976ad71860d98fd6fe82ae1c87d9d27692e70c1089cd2', nor_gl: '571eb16b158eb8581ab5348579a26f42c3c711536941f347074795e79afe6329', arm: 'cb339e77a48fd0929e75daa8085e567a999fead74a851b9b1d4ab74392b56c2f', Displacement: 'f8d2b099b9212b649e88fe17d1cad042e70409d28c6ae05ef174a6ac772c7016' } },
    { id: 'rock', asset: 'rocky_terrain_02', sha256: { Diffuse: '9b042fe0618ffbc3650592456d7d8d265ba9a1cb5ce802f5f1d86b7ee79508a1', nor_gl: '556ed903180a9431b253fc1c334c769dc4615c5c0f4ef1cedf20533ae8409ce8', arm: '8d658c2836ca4b8e436b29cc4b909ac273289f689cd064c459d7e9ae0d554789', Displacement: '84a544dad4d12da56962297dbc7c64813c918ca4942cc8b71b5a18799e454c24' } },
    { id: 'cliff_rock', asset: 'dark_rock', sha256: { Diffuse: '0f01bfec36ec4546e23576a10c52ef073f9eb815826c5fce2a1cdb08cd8188b8', nor_gl: 'abb3c5f1f932693537333a6d467c3e79bb810afa84416d0deaa10ead9fb4f628', arm: 'd3a26098ea5329f78a42e223e57c10f00af2a72854982197cc37cc151aa2fd5f', Displacement: 'b72e529899ee15361d5b3ca14a75d6bbfecb7164388a4bf76a70809bbd978b77' } },
    { id: 'sand', asset: 'coast_sand_01', sha256: { Diffuse: 'e1c37ea8b4282fda612b0584d864ca4eef2da28c2fa9f3930cad9209414eb979', nor_gl: 'e5b1430c751727c8ab0332adfd8960c48342936146de258aa9b7736630cdbb62', arm: '0e1cc154bc6163f1f7f48aa4839876f6cae84b5b53f9ac3c2bf4c54057373e00', Displacement: '063a569b436f64f3efd32e4dee256814b40cdb3994c55b4de5748bd074941db5' } },
    /* P2a (docs/P2_REAL_GROUND.md): the path's own scans. Pins were accepted with
     * `--repin` on the day they were first fetched; a mismatch is still a hard error. */
    { id: 'v_trail_dirt', asset: 'dry_ground_rocks', sha256: { Diffuse: 'ebfb8b98b48a4fcafac354d1e206944824c549e93ea6d977f69664f0dc3dbb6a', nor_gl: '6e4d9e19c8fb010aaebf7b95105d8b501c08590a0e03e0dbcc8cf98886edae4e', arm: 'b50476ee925418fe81560bc0b2cb709f7f2d0309eed4e4ada89c6f47330f018f', Displacement: 'a0fea34701a09a6d073768ac35d3b979e7ec7befb1fdc83976cd15f8eaeca63e' } },
    { id: 'v_trail_grit', asset: 'rocky_trail_02', sha256: { Diffuse: 'd755ac6c70729afce6bb78b9a265d16bdf599ece64f4f079d681433e77bb24a9', nor_gl: 'd85fc706716b921e1511b5dc0730ed820c904fe68603605a161095501622c0dd', arm: '2f8d71fb073c893e6a8330268d59eb85b4e3f46bbf41fa0b9bb7b230d1a0542f', Displacement: '9c97808021d2a764c417d4a08f1bd2e8599dd4b560df9e1217eacca5148ccd7a' } },
    { id: 'trail_gravel', asset: 'gravelly_sand', sha256: { Diffuse: 'cdab7130a67bc70f8c241b9ab2cd41b731d2baf1ec533939a333573b80070dd6', nor_gl: '191985454de9403961aab2a6ffd33b6ca1e4c2715712e03f3c928a8140322719', arm: 'ebbb750c2112813901f424e83c901a0bb103276755beb4fb9b7df7ab0e0732fc', Displacement: '1708db581f6a915b25af3711a923e4b7e7da79ba0828f113797e42d4bd308a08' } },
    { id: 'trail_edge', asset: 'leafy_grass', sha256: { Diffuse: '8e1c6d21365d4b89bc5a35ab664da98a78dbc3ab9ba6100474881c8619a5b113', nor_gl: 'df0cf0ce96e653f033e5b934d5b12995464bda027aa53bd12e329be889aa9f45', arm: '70d61c669fe9d186a84f5bb50e8a337083014d7e46534306a89d47d48fd5eb0e', Displacement: 'de34be0f135a3c92fe6e55cca9501a4cc40e02e84de9cc4c7fefded1da5bd3f3' } },
    /* R3 CP3.1 (docs/realism/ASSETS.md 3): the three REAL-mode ground layers, picked with
     * `node tools/scan_candidates.mjs` against the ASSETS 1 checks (albedo mean within
     * +-12 per channel of the ASSETS 3 target, 64x64-block luminance std under 12 % of the
     * mean, wrap seam ~1.00, Displacement present, 2K source):
     *   meadow_thatch  brown_mud_leaves_01  101,84,51 vs 95,80,50   std 6.0  seam 1.00
     *   forest_litter  forest_ground_05      88,68,46 vs 80,62,40    std 2.0  seam 1.03
     *   scree          river_small_rocks    121,108,91 vs 120,110,95 std 5.3  seam 1.09
     * Pins were accepted with `--repin` on the day they were first fetched. */
    { id: 'meadow_thatch', asset: 'brown_mud_leaves_01', sha256: { Diffuse: '29c997d77f56e4ea16d3e998a306be0c17fddb28ab4822657c7cd8249040ffda', nor_gl: 'b6ec386e00d9d2a1c3a1da6a98a67066b0dfaa88ddb779341df29700cf081bdf', arm: 'a80135a30b7ea0f29f093269acae10f83d327dcc0a20bc10083da59843988c15', Displacement: '3688c1acc705f604ffdaf956064c898658bcd2d8b0258e437e671390c896abb8' } },
    { id: 'forest_litter', asset: 'forest_ground_05', sha256: { Diffuse: '5a626d6512200a868a0c03bad046076ff07c60ab8ead6f4af9d5fa82c1bc09c6', nor_gl: '55f8c6675c20c69da33c6daa2052580746996441feae3de53c9b720b3b4fcc49', arm: '698bab58ef770fa57fb96ea7256c878973532bb099492ddec5b8bbdeebe4ec1a', Displacement: '6dae63182d5b11799990aba1f2a4949e3fc1113e5b6120c71b58dc6f20f9cef7' } },
    { id: 'scree', asset: 'river_small_rocks', sha256: { Diffuse: '656a20860f5960cc0f442dd425bfe4607052ab1749efdde35d60c5df9639beac', nor_gl: '4468fc6354767fd959b74e4cb7095d061e533268189c2336e03cb0be1bddc250', arm: '073109b53a7b909c4eb705546c03b853c7bcaac92c8e6803ed0382f377e4184f', Displacement: '1291b6956b5c58ed094e094a8b9ed1ae4badd0cd7fc0fbe5ed2e64b138c6c332' } },
  ]
};

/* Variant scans (src/config/materialVariants.ts): more Poly Haven sets per material,
 * fetched into `assets/raw/v_<asset>/` exactly like the base sets. Pins live here,
 * keyed by asset; a variant without a pin fails like any mismatch until `--repin`. */
const VARIANT_PINS = {
  aerial_grass_rock: { Diffuse: '1a2ddfa4652adbe00447b940c40019d46f4b88245bc1b341cdf622c2110b7bc5', nor_gl: 'c6aa14b042ce243f93a6ca807f46a085711c23ad316b104578e92df7770ee285', arm: 'a7daabd9aa877f861ced2830b792709f31a399324db47df2bdac256c0414fc14', Displacement: '402db9334208ac6b505e4aa955ee9564d04073e5507b49adfc84282c26181dc8' },
  aerial_rocks_02: { Diffuse: 'f759d2471cb6a4b3b37d0a5a249adbad1d4d48d67825f37622a603dac8d9bb22', nor_gl: 'e7ad2a65b446ef70c3eb8b32267bee74d91d9759ed52c349c38e34cfd62d079e', arm: '14f3b479a298061f846ce59bb4c0bf856499f8e3303070c1ea632a15a6d5da6d', Displacement: 'd67a273e73cafdcda427a969660edcd1e58ab124fc9f17206068995d4f5b735b' },
  brown_mud_rocks_01: { Diffuse: 'aa4b314c8e488c2d3d0db399e1023420ffb2198293f7ed07441bde7e70c8c57e', nor_gl: '23bdf3ea51a396379183e01e5899e62cedcda151c5eb1cd9af95330330feca82', arm: '602c47068ca113726f70259bd6ea12fcdfa3b9034e2cfed9012c27bde8f5ae2c', Displacement: 'd0fa5d1baeeb62c54eb99a05947336b9fd91e19d7ce9a58c8dcc2c6c807622d4' },
  coast_sand_02: { Diffuse: '3dba77f23cecaa8ab16889fe9b30f2018a24f2afb002d1c046143b9a5e097946', nor_gl: 'abe4db0d3dd5a5166550905e54bb0ee94d7c3e8e1e5e25116b1042a2748874a3', arm: '60c3f0eacf014277e039fc66f42beacaf58f6ed9ba421ffcd7884171b6167fb3', Displacement: 'a234465bba347b08539552a53fb26b09086690cb73ac3233c186f5f3e62b7c9b' },
  coast_sand_05: { Diffuse: '3801d3734d522b29d728e2b5f478dd2e2f537bd091bb2ab39cad9880da96a8ac', nor_gl: 'caa5814cdf3131b9ace6ab340b6b2f598bb39fc172d56a8da056a5739eb7eb48', arm: '51a19bb266d24f3e1c58eab9bd1793d5f26fd8401b362652e2b9178a48011c70', Displacement: '632c94959798e2bcc6cbbfd055ce22558f5cb604f1bcc74c5f12069789b3d74d' },
  dark_rock_02: { Diffuse: 'da78fb6dd90414ada98f6e1627aca6bc1acb480c8bce7aabfbde8e3beb666a71', nor_gl: '37710c782598f158e07310dcbd3a8a89247d31255e6f21136707f66c3653bdec', arm: 'e34aa572f0c578eadbf9d812ad514a22775880c7b19a6b98e979d99474fccbb5', Displacement: '65cf6d7072bfabab4736d165e986c4ae6e0cb2789be1babbb55618bf010779ea' },
  forest_ground_04: { Diffuse: '24b8aaf4c8547305d80b0e029ec365219ab1b90748d4ca5651bdc9e75bfde5e6', nor_gl: 'b37ac799ed410976541e0011c246fca254e74eaa3f096ae7a7d74178db5a6d9b', arm: 'a6086cb5611fabcc3dd4c9ac74bcf6cf8ed5d07e136ebe51255a5a3bea9e42c6', Displacement: '2ab943aedc87e4f258db43365c65d9cb834923c85817bc8fc8262397014a35a5' },
  grass_ground: { Diffuse: '4272bddc71a7fa659d1deeb13a9df8c42e68a5ac8cde7523187e4a081e028258', nor_gl: 'effa95c06af273c974476d9a74a234668a1c9292f60fffb4fa40348d638ee7f3', arm: '79554d3cb2c1cbf4351960e16bc6bba004fa3112d256ff1b500ac994694b5673', Displacement: '7871dd774df740647f16341196f60b6680c69f8073046ae9129f4a319685f2db' },
  gravel_stones: { Diffuse: 'cacad132d39976f66451271b4eeb1e6ee11ecbff2cd3160f2b9d4323aa2b0136', nor_gl: '13a0218f69539da3e8f9ad805213ce311a936d30c05558d8e42ebb46fde5b7eb', arm: '58c21dcfbfcbe7aa423dced4872bb0eff2988aae303cf268e787a102eb80a3dc', Displacement: '05e5ced91f3f3785e79ae825916c26ef4597a6c8b4d47a1e23f8eb212a2a174b' },
  lichen_rock: { Diffuse: 'f2ec7a10c6cb929653278e00dcfb0e7e07aea178136a37eac7478d2b9cdd5e96', nor_gl: '89b28336282a07492080a20725d18c7649ae69b1d8e10187ffe143c804bd6d2c', arm: '957b2195e9c9addbec23add8b05315d9e9e5b4ab301c2f1f0595db4f6bca982e', Displacement: 'f1e7b11ae7f95250b62fb39006b5ae7f5e46db800bfa4a6cccc3f9d320132443' },
  rock_ground: { Diffuse: '258eb28b52706570d721e0b0f5e08ebcc9d4e3829c11abc54a8ca103fd552f06', nor_gl: '08b5280aad66563d642398d3bb018568e54df8aa3140c077adabe39598c7449d', arm: '6e34d537bf3987183a6d2134676ec30b5d141cdf8275b3cf420813e4b036add4', Displacement: 'c21309a994b01f73b1b992ce4bdb4ef60b5848243fe5bafd10feac242524d5c4' },
  rocks_ground_02: { Diffuse: 'a2a4fc4e10a307ca6e345e0df50d6115ba1058174de915bfcfdd5ff3f49dc2fa', nor_gl: 'bde35636a0c548e57006917287e067d11abf3bfac2d70373162deb171ca9a4ef', arm: 'dc327dd84c9526d8accb821bedc5d38cf573ae208737639037359d0f29246ea1', Displacement: 'c0051e07e1a0684d9d0d88a02e8e42d77e1fb85e46e3b78636ee212a9a4d0759' },
  rocky_terrain_03: { Diffuse: 'b8668e8b26919174d878c3abe29aa2ad49a2e698d5881c8c2d888fce14852324', nor_gl: '6a832fe02b282b7bc89685b6e296997f4756b38d8c588e654c224b10c898a664', arm: 'c12fa543ab9f4e0570009ec20f3f784bc74e94897737019414233f641a16738c', Displacement: '5f07b0254273d150d75f66c37fd733a71003c5336d816aedf36715c84a47de6f' },
};
const NO_PIN = { Diffuse: '', nor_gl: '', arm: '', Displacement: '' };
for (const m of fs
  .readFileSync(path.join(ROOT, 'src', 'config', 'materialVariants.ts'), 'utf8')
  .matchAll(/\{ base: '([a-z_]+)', asset: '([A-Za-z0-9_]+)' \}/g)) {
  PH.sets.push({ id: `v_${m[2]}`, asset: m[2], sha256: VARIANT_PINS[m[2]] ?? NO_PIN });
}

const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const force = args.includes('--force') || args.includes('--repin');
const repin = args.includes('--repin');

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return buf;
}

/** The per-set marker listing the maps we extracted, so a re-run is a no-op
 * without re-reading (or re-downloading) the zip. */
const marker = (dir) => path.join(dir, '.maps.json');

function readMarker(dir) {
  if (!fs.existsSync(marker(dir))) return null;
  return JSON.parse(fs.readFileSync(marker(dir), 'utf8')).map((our) => ({ our }));
}

/** One set: zip -> the normalised PNGs it actually carries.
 * Returns {id, asset, files: {name: {bytes, sha256}}, missing: string[]}. */
async function fetchSet(set) {
  const dir = path.join(RAW, set.id);
  fs.mkdirSync(dir, { recursive: true });
  if (only.length && !only.includes(set.id)) return report(set, readMarker(dir));
  let maps = readMarker(dir);
  if (!maps || force) {
    const zip = path.join(RAW, `${set.asset}_${SOURCE.archive}.zip`);
    if (!fs.existsSync(zip)) {
      const url = `${SOURCE.host}/get?file=${set.asset}_${SOURCE.archive}.zip`;
      process.stdout.write(`  ${set.asset}: ${url}\n`);
      await download(url, zip);
    }
    // Check the archive itself, every run, before trusting its contents.
    const got = sha256(fs.readFileSync(zip));
    if (got !== set.sha256) {
      const msg = `${set.asset} archive is ${got}, pinned ${set.sha256}`;
      if (!repin) {
        throw new Error(
          `${msg}\n  upstream re-encoded the asset: review it, then re-pin with\n` +
            `  node tools/fetch_assets.mjs --only=${set.id} --repin`
        );
      }
      console.warn(`  ${msg}\n  --repin: set ${set.id} sha256 to '${got}'`);
    }
    // Member names differ per set (not every asset ships every map), so ask the
    // archive what it holds and extract the intersection.
    const members = new Set(
      execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean)
    );
    maps = Object.entries(SOURCE.maps)
      .map(([our, theirs]) => ({ our, member: `${set.asset}_${SOURCE.archive}_${theirs}.png` }))
      .filter((w) => members.has(w.member));
    for (const need of SOURCE.required) {
      if (!maps.some((w) => w.our === need)) {
        throw new Error(`${set.asset} zip is missing the required map '${need}'`);
      }
    }
    // -j drops the archive's directory, so the member name is the whole match.
    execFileSync('unzip', ['-o', '-j', '-q', zip, ...maps.map((w) => w.member), '-d', dir], {
      stdio: 'inherit'
    });
    for (const w of maps) fs.renameSync(path.join(dir, w.member), path.join(dir, `${w.our}.png`));
    fs.writeFileSync(marker(dir), JSON.stringify(maps.map((w) => w.our)) + '\n');
  }
  return report(set, maps);
}

/** One Poly Haven set: four pinned 2K JPGs -> the five normalised PNGs the packer
 * reads. The JPGs stay in `<id>/src/`, so a re-pack never re-downloads; the PNGs
 * are 1:1 channel copies (no resize, no colour conversion) - sharp decodes the
 * JPEG, `extractChannel` lifts R or G out of `arm`, and PNG keeps the bytes
 * lossless, which is what makes the sha256 above mean "the same pixels". */
async function fetchPhSet(set) {
  const dir = path.join(RAW, set.id);
  const src = path.join(dir, 'src');
  fs.mkdirSync(src, { recursive: true });
  if (only.length && !only.includes(set.id))
    return report(set, readMarker(dir), PH.required, 'polyhaven');
  let maps = readMarker(dir);
  if (!maps || force) {
    for (const [map, pin] of Object.entries(set.sha256)) {
      const file = path.join(src, `${map}.jpg`);
      if (!fs.existsSync(file)) {
        const meta = await (await fetch(`${PH.api}${set.asset}`)).json();
        const url = meta[map][PH.resolution].jpg.url;
        process.stdout.write(`  ${set.asset}/${map}: ${url}\n`);
        await download(url, file);
      }
      const got = sha256(fs.readFileSync(file));
      if (got !== pin) {
        const msg = `${set.asset}/${map} is ${got}, pinned ${pin}`;
        if (!repin) {
          throw new Error(
            `${msg}\n  upstream re-encoded the scan: review it, then re-pin with\n` +
              `  node tools/fetch_assets.mjs --only=${set.id} --repin`
          );
        }
        console.warn(`  ${msg}\n  --repin: set ${set.id} sha256.${map} to '${got}'`);
      }
    }
    const jobs = [
      ...Object.entries(PH.maps).map(([theirs, our]) => ({
        our,
        file: path.join(src, `${theirs}.jpg`)
      })),
      ...Object.entries(PH.splits).map(([our, s]) => ({
        our,
        file: path.join(src, `${s.from}.jpg`),
        channel: s.channel
      }))
    ];
    maps = [];
    for (const j of jobs) {
      const img = sharp(j.file);
      await (j.channel === undefined ? img : img.extractChannel(j.channel))
        .png()
        .toFile(path.join(dir, `${j.our}.png`));
      maps.push({ our: j.our });
    }
    fs.writeFileSync(marker(dir), JSON.stringify(maps.map((w) => w.our)) + '\n');
  }
  return report(set, maps, PH.required, 'polyhaven');
}

function report(set, maps, ourMaps = Object.keys(SOURCE.maps), source = 'ambientCG') {
  const files = {};
  for (const w of maps ?? []) {
    const file = path.join(RAW, set.id, `${w.our}.png`);
    if (!fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    files[`${w.our}.png`] = { bytes: buf.length, sha256: sha256(buf) };
  }
  const missing = ourMaps.filter((m) => !files[`${m}.png`]);
  if (missing.length) {
    process.stdout.write(`  ${set.asset}: no ${missing.join(', ')} (packed with fallbacks)\n`);
  }
  return { id: set.id, asset: set.asset, source, files, missing };
}

function writeLicenses(entries) {
  const ph = entries.filter((e) => e.source === 'polyhaven');
  const acg = entries.filter((e) => e.source !== 'polyhaven');
  const lines = [
    '# Asset licences',
    '',
    'Every file the build ships or the packer consumes is recorded here. Raw',
    'downloads live in `assets/raw/` (gitignored, several hundred MB, re-fetchable',
    'with `node tools/fetch_assets.mjs`, which verifies every file against the',
    'sha256 pinned in that tool). The packed arrays in `public/materials/` are',
    'DERIVED and gitignored too: `npm run assets` (or `prebuild`) regenerates them',
    'from this table, and they ship inside `dist/`.',
    '',
    `## Ground materials, scanned (PM4) - ${PH.author}`,
    '',
    `Licence: ${PH.license} (${PH.licenseUrl}) - no attribution required,`,
    'but recorded here per AGENTS. Source: [Poly Haven](https://polyhaven.com/textures),',
    `${PH.resolution} JPG sets: \`Diffuse\`, \`nor_gl\` (OpenGL +Y up), \`arm\``,
    '(AO/roughness/metallic in R/G/B) and `Displacement`. `tools/fetch_assets.mjs`',
    'normalises them into the five PNG names the packer reads.',
    '',
    '| material id | Poly Haven asset | source page | maps kept | sha256 (Diffuse / nor_gl / arm / Displacement) |',
    '|---|---|---|---|---|',
    ...ph.map((e) => {
      const kept = PH.required.filter((m) => e.files[`${m}.png`]);
      const pin = PH.sets.find((s) => s.id === e.id)?.sha256 ?? {};
      const pins = ['Diffuse', 'nor_gl', 'arm', 'Displacement']
        .map((m) => `${m} ${String(pin[m] ?? '').slice(0, 12)}…`)
        .join('<br>');
      return `| \`${e.id}\` | ${e.asset} | <https://polyhaven.com/a/${e.asset}> | ${kept.join(', ')} | ${pins} |`;
    }),
    '',
    `## Ground materials, procedural-era (PM1) - ${SOURCE.author}`,
    '',
    `Licence: ${SOURCE.license} (${SOURCE.licenseUrl}). Source:`,
    '[ambientCG](https://ambientcg.com), 1K PNG sets, `NormalGL` variants.',
    'PM4 kept only the set Poly Haven has no equivalent for.',
    '',
    '| material id | ambientCG asset | source page | maps kept (of ' +
      Object.keys(SOURCE.maps).join('/') +
      ') | archive sha256 |',
    '|---|---|---|---|---|',
    ...acg.map((e) => {
      const kept = Object.keys(SOURCE.maps).filter((m) => e.files[`${m}.png`]);
      const pin = SOURCE.sets.find((s) => s.id === e.id)?.sha256 ?? '';
      return `| \`${e.id}\` | ${e.asset} | <${SOURCE.host}/a/${e.asset}> | ${kept.join(', ')} | ${pin.slice(0, 12)}… |`;
    }),
    '',
    'No other third-party imagery is used. Nothing from Death Stranding itself:',
    'we copy the mood, never the content.',
    ''
  ];
  fs.writeFileSync(path.join(ROOT, 'assets', 'LICENSES.md'), lines.join('\n'));
}

fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(path.join(ROOT, 'assets'), { recursive: true });
const entries = [];
for (const set of PH.sets) {
  process.stdout.write(`${set.id} <- polyhaven/${set.asset}\n`);
  entries.push(await fetchPhSet(set));
}
for (const set of SOURCE.sets) {
  process.stdout.write(`${set.id} <- ${set.asset}\n`);
  entries.push(await fetchSet(set));
}
fs.writeFileSync(
  path.join(RAW, 'manifest.json'),
  JSON.stringify(
    {
      sources: {
        ambientCG: { host: SOURCE.host, archive: SOURCE.archive },
        polyhaven: { api: PH.api, resolution: PH.resolution }
      },
      sets: entries
    },
    null,
    2
  ) + '\n'
);
writeLicenses(entries);
process.stdout.write(
  `wrote assets/LICENSES.md and assets/raw/manifest.json (${entries.length} sets)\n`
);
