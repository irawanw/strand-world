/* fetch_eztree.mjs - download the ez-tree v2.0.0 bark + leaf textures (TE1).
 *
 * Purpose: fill `assets/raw/eztree/` (gitignored) with the 11 CC0 ambientCG bark
 * sets and the 4 leaf PNGs ez-tree v2.0.0 (commit 9eac30e) ships, then PACK the
 * ones the shipped presets reference into `public/eztree/` so they ride inside
 * dist/. The presets (src/config/ezTreeKinds.ts) name Bark001/002/003 + the four
 * leaves; the other eight bark sets are vendored (pinned, re-fetchable) but not
 * packed, because the deploy budget (AGENTS: <1.5 GB, <8 s startup) will not
 * carry 45 MB of bark no preset asks for - one row in PACK_BARK and they ship.
 * Inputs: none (the table below is the pin list: url + sha256 + bytes per file).
 * Flags: `--only=bark003,pine` (substring match on path), `--force` (re-download
 * even if the file is present), `--pack-only` (skip download, just repack).
 * Outputs: `assets/raw/eztree/<path>` (the vendor store) and
 * `public/eztree/{bark,leaves}/<file>` (the pack, gitignored, ships in dist).
 * Invariants: assets/raw/eztree/ is gitignored, so this file is the ONLY way to
 * get them; the sha256 + magic-byte checks are what make "the same table" mean
 * "the same pixels" a year from now. Git LFS is the trap: a raw.githubusercontent
 * fetch of an LFS file returns a 131-byte POINTER, not the JPEG, so every file is
 * checked for its JPEG (FFD8) / PNG (89504E47) signature after the hash.
 * How to change safely: to add a bark set, add its row (url + sha256 + bytes) to
 * PINS and, if a preset will use it, its id to PACK_BARK; re-run this tool.
 * Usage: node tools/fetch_eztree.mjs [--only=..] [--force] [--pack-only] */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const RAW = join(ROOT, 'assets/raw/eztree');
const PUB = join(ROOT, 'public/eztree');
const argv = process.argv.slice(2);
const only = (argv.find((a) => a.startsWith('--only=')) ?? '').slice(7);
const force = argv.includes('--force');
const packOnly = argv.includes('--pack-only');

/** The pin list: ez-tree v2.0.0 @ 9eac30e, media.githubusercontent (LFS media). */
const PINS = [{"kind": "leaf", "name": "ash", "path": "leaves/ash.png", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/leaves/ash.png", "sha256": "5ec987db3829a839856c32c79b18a33a78f209e911cad55c65abfb77f30e2d29", "bytes": 181423}, {"kind": "leaf", "name": "aspen", "path": "leaves/aspen.png", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/leaves/aspen.png", "sha256": "6c8cbfa3eda0f070df6ebb3c8ec6899400f3c966d1658fcfd9ae518347c2dcb9", "bytes": 142116}, {"kind": "leaf", "name": "oak", "path": "leaves/oak.png", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/leaves/oak.png", "sha256": "24451223cf396d22910a4932b8bb996a7274e63d81e24128c96a430ab67822b1", "bytes": 238115}, {"kind": "leaf", "name": "pine", "path": "leaves/pine.png", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/leaves/pine.png", "sha256": "88be36a2387554ac4b7c7d1549eae454a37ad896e8e33a7d6ae5956bd169ab08", "bytes": 303684}, {"kind": "bark", "set": "Bark001", "map": "Color", "path": "bark/Bark001_1K-JPG/Bark001_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark001_1K-JPG/Bark001_1K-JPG_Color.jpg", "sha256": "2a7e8c742aa0110057d7a3ff0e8ec193c26ef23b77bc778fb9258c0e41b29474", "bytes": 831490}, {"kind": "bark", "set": "Bark001", "map": "NormalGL", "path": "bark/Bark001_1K-JPG/Bark001_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark001_1K-JPG/Bark001_1K-JPG_NormalGL.jpg", "sha256": "d7a275aa573a701d8814d7378abd8ea227f651ae6da33f8c57a6b862419e621e", "bytes": 1270807}, {"kind": "bark", "set": "Bark001", "map": "Roughness", "path": "bark/Bark001_1K-JPG/Bark001_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark001_1K-JPG/Bark001_1K-JPG_Roughness.jpg", "sha256": "2c0829e7a04b78234357ac6eb93173667fab9191c4340343ce88dddfcca1e6fd", "bytes": 397062}, {"kind": "bark", "set": "Bark002", "map": "Color", "path": "bark/Bark002_1K-JPG/Bark002_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark002_1K-JPG/Bark002_1K-JPG_Color.jpg", "sha256": "2c149035a03f1b56001ba444d5c22ad97a191a1fe3a2b90e1fdaf5a8415ca55a", "bytes": 1454888}, {"kind": "bark", "set": "Bark002", "map": "NormalGL", "path": "bark/Bark002_1K-JPG/Bark002_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark002_1K-JPG/Bark002_1K-JPG_NormalGL.jpg", "sha256": "e3a8e0b28ca156c9c4ab89343b55394bbef590b8b8f532be9a95aaebd286377e", "bytes": 2458940}, {"kind": "bark", "set": "Bark002", "map": "Roughness", "path": "bark/Bark002_1K-JPG/Bark002_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark002_1K-JPG/Bark002_1K-JPG_Roughness.jpg", "sha256": "2e2e898aec606742456bb83dd6b54079cfd26b3a88c145db9cc0cde75a6e21bf", "bytes": 675419}, {"kind": "bark", "set": "Bark003", "map": "Color", "path": "bark/Bark003_1K-JPG/Bark003_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark003_1K-JPG/Bark003_1K-JPG_Color.jpg", "sha256": "9b0a65088b63ce2d5d2e5b7c33275dbc928e6e6674270f07ccc635d9eb742e73", "bytes": 1261332}, {"kind": "bark", "set": "Bark003", "map": "NormalGL", "path": "bark/Bark003_1K-JPG/Bark003_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark003_1K-JPG/Bark003_1K-JPG_NormalGL.jpg", "sha256": "22dbd485bc158140decf00e53a73390af74566990a29ad866ce18a396dc0345f", "bytes": 2568702}, {"kind": "bark", "set": "Bark003", "map": "Roughness", "path": "bark/Bark003_1K-JPG/Bark003_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark003_1K-JPG/Bark003_1K-JPG_Roughness.jpg", "sha256": "57f63ad973b506ed16a84eaa0e1c386aafb7f79100d748a59aad7d27074ef284", "bytes": 656514}, {"kind": "bark", "set": "Bark004", "map": "Color", "path": "bark/Bark004_1K-JPG/Bark004_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark004_1K-JPG/Bark004_1K-JPG_Color.jpg", "sha256": "63efa0c70f9a93edc15a3c568026066a55dc2c26de096b7b5aa327d5e9c6eee1", "bytes": 1587888}, {"kind": "bark", "set": "Bark004", "map": "NormalGL", "path": "bark/Bark004_1K-JPG/Bark004_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark004_1K-JPG/Bark004_1K-JPG_NormalGL.jpg", "sha256": "197e9ba1317517433d59f327cb7c8fac04b91b27b2f54ba16a58c4b2e329a180", "bytes": 2368990}, {"kind": "bark", "set": "Bark004", "map": "Roughness", "path": "bark/Bark004_1K-JPG/Bark004_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark004_1K-JPG/Bark004_1K-JPG_Roughness.jpg", "sha256": "e508b7dbf618087badc628ef6271290e5ecbe8163a2f6bc83957a1c9687b357a", "bytes": 608369}, {"kind": "bark", "set": "Bark006", "map": "Color", "path": "bark/Bark006_1K-JPG/Bark006_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark006_1K-JPG/Bark006_1K-JPG_Color.jpg", "sha256": "f9a3a95bcfbb92cc9615bf04d8f4e3b033ce5791d5d7c9c6a486ef6efa8b9915", "bytes": 1866671}, {"kind": "bark", "set": "Bark006", "map": "NormalGL", "path": "bark/Bark006_1K-JPG/Bark006_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark006_1K-JPG/Bark006_1K-JPG_NormalGL.jpg", "sha256": "77556c40964453ba50e3e24a63213b0f647556b2083f4e5409af7b98139b8f00", "bytes": 2306105}, {"kind": "bark", "set": "Bark006", "map": "Roughness", "path": "bark/Bark006_1K-JPG/Bark006_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark006_1K-JPG/Bark006_1K-JPG_Roughness.jpg", "sha256": "78553f8b3bd82ed383bbc86062c60a1fb31e079b301ae07c65f14e7e3eddcbe0", "bytes": 611090}, {"kind": "bark", "set": "Bark007", "map": "Color", "path": "bark/Bark007_1K-JPG/Bark007_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark007_1K-JPG/Bark007_1K-JPG_Color.jpg", "sha256": "8dc5c5ac6366c8030c96da04d77d3a42dfd52d9c806b44630618b7db97c907b5", "bytes": 1756785}, {"kind": "bark", "set": "Bark007", "map": "NormalGL", "path": "bark/Bark007_1K-JPG/Bark007_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark007_1K-JPG/Bark007_1K-JPG_NormalGL.jpg", "sha256": "0526a8635bab206965df578110366277e0d1e49ecde1be311c73c6d2bacbecdc", "bytes": 2468851}, {"kind": "bark", "set": "Bark007", "map": "Roughness", "path": "bark/Bark007_1K-JPG/Bark007_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark007_1K-JPG/Bark007_1K-JPG_Roughness.jpg", "sha256": "f161ed84bdcc7442b8e92909028ec749656e08bf78ea5d7c8f2311a1255c4d34", "bytes": 623379}, {"kind": "bark", "set": "Bark008", "map": "Color", "path": "bark/Bark008_1K-JPG/Bark008_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark008_1K-JPG/Bark008_1K-JPG_Color.jpg", "sha256": "d4ad43dcbbed91df21f5929b094dc185bfd519cac0b2a30ee5f9844fc9abee23", "bytes": 787414}, {"kind": "bark", "set": "Bark008", "map": "NormalGL", "path": "bark/Bark008_1K-JPG/Bark008_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark008_1K-JPG/Bark008_1K-JPG_NormalGL.jpg", "sha256": "59a354e1617eb075bc3e0dc1a627f472d364b1a2141c3cc90f14c924860334bc", "bytes": 1177960}, {"kind": "bark", "set": "Bark008", "map": "Roughness", "path": "bark/Bark008_1K-JPG/Bark008_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark008_1K-JPG/Bark008_1K-JPG_Roughness.jpg", "sha256": "3ab2520821001056d606ea81cdc493d10d3fd8979fa946626d9dc44977393c66", "bytes": 276690}, {"kind": "bark", "set": "Bark012", "map": "Color", "path": "bark/Bark012_1K-JPG/Bark012_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark012_1K-JPG/Bark012_1K-JPG_Color.jpg", "sha256": "772d7a35b1d93bce6de7ad8adeabfb6cc126ba52d07b7c9103ed9a7e65dac577", "bytes": 1711274}, {"kind": "bark", "set": "Bark012", "map": "NormalGL", "path": "bark/Bark012_1K-JPG/Bark012_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark012_1K-JPG/Bark012_1K-JPG_NormalGL.jpg", "sha256": "516a7c92605277d05c7fcdc8fb468572ccdba10a661da1212a10c57977d449b6", "bytes": 2443285}, {"kind": "bark", "set": "Bark012", "map": "Roughness", "path": "bark/Bark012_1K-JPG/Bark012_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark012_1K-JPG/Bark012_1K-JPG_Roughness.jpg", "sha256": "65bba089b8b7589e0dd6107fe418faaaa2ededcd610de4f9c9897bde763356a9", "bytes": 728470}, {"kind": "bark", "set": "Bark013", "map": "Color", "path": "bark/Bark013_1K-JPG/Bark013_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark013_1K-JPG/Bark013_1K-JPG_Color.jpg", "sha256": "4f325f9fef7b2ff4822a038dd2001e1ccb7e06fe7f9b2b5c444be476c75e886c", "bytes": 1796696}, {"kind": "bark", "set": "Bark013", "map": "NormalGL", "path": "bark/Bark013_1K-JPG/Bark013_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark013_1K-JPG/Bark013_1K-JPG_NormalGL.jpg", "sha256": "6a2023c0fd45963b76c19f160ec95e25fdca4d47cdb3303146d5ed02d5bef680", "bytes": 2135282}, {"kind": "bark", "set": "Bark013", "map": "Roughness", "path": "bark/Bark013_1K-JPG/Bark013_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark013_1K-JPG/Bark013_1K-JPG_Roughness.jpg", "sha256": "148db8983201389e2ffa1dc8f9179be4bc984fa63869532c3a9c24c56b257ef2", "bytes": 708008}, {"kind": "bark", "set": "Bark014", "map": "Color", "path": "bark/Bark014_1K-JPG/Bark014_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark014_1K-JPG/Bark014_1K-JPG_Color.jpg", "sha256": "da297aff93460d294a6a7b2976fbf1029de27127a66ba56a3cf0ef21ac77c493", "bytes": 1673314}, {"kind": "bark", "set": "Bark014", "map": "NormalGL", "path": "bark/Bark014_1K-JPG/Bark014_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark014_1K-JPG/Bark014_1K-JPG_NormalGL.jpg", "sha256": "04c449835e79c8829190ea07af41efec46655e347da4048c49b3b0f0d8538a2e", "bytes": 1739655}, {"kind": "bark", "set": "Bark014", "map": "Roughness", "path": "bark/Bark014_1K-JPG/Bark014_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark014_1K-JPG/Bark014_1K-JPG_Roughness.jpg", "sha256": "a7e174d0e65de45a397fecf23d0a62a228bf3589fcf79eb0428b231db5e26a05", "bytes": 802004}, {"kind": "bark", "set": "Bark015", "map": "Color", "path": "bark/Bark015_1K-JPG/Bark015_1K-JPG_Color.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark015_1K-JPG/Bark015_1K-JPG_Color.jpg", "sha256": "53017d41e31312612a0f21e5573995a501ac151464b50725a499b947c4b28f94", "bytes": 1772314}, {"kind": "bark", "set": "Bark015", "map": "NormalGL", "path": "bark/Bark015_1K-JPG/Bark015_1K-JPG_NormalGL.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark015_1K-JPG/Bark015_1K-JPG_NormalGL.jpg", "sha256": "0e31a6df287933022ec6e0ee83d19acf9a8de0192a7531d258a9853f1db05db3", "bytes": 2174017}, {"kind": "bark", "set": "Bark015", "map": "Roughness", "path": "bark/Bark015_1K-JPG/Bark015_1K-JPG_Roughness.jpg", "url": "https://media.githubusercontent.com/media/dgreenheck/ez-tree/9eac30e99696b53a85e425d22e51aa0a7501705a/src/app/public/textures/bark/Bark015_1K-JPG/Bark015_1K-JPG_Roughness.jpg", "sha256": "6b88ce1481f3d2c509de938cddb5626930a6b16f2ee82de788c0eae1a2d5ab34", "bytes": 692388}];

/** The bark sets the shipped presets reference; everything else is vendored only. */
const PACK_BARK = ['Bark001', 'Bark002', 'Bark003'];

const MAGIC = { jpg: Buffer.from([0xff, 0xd8]), png: Buffer.from([0x89, 0x50, 0x4e, 0x47]) };

function verify(buf, pin) {
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== pin.sha256) throw new Error(`sha256 mismatch ${pin.path}: ${got.slice(0, 12)} != ${pin.sha256.slice(0, 12)}`);
  if (buf.length !== pin.bytes) throw new Error(`size mismatch ${pin.path}: ${buf.length} != ${pin.bytes}`);
  const magic = pin.path.endsWith('.png') ? MAGIC.png : MAGIC.jpg;
  if (!buf.subarray(0, magic.length).equals(magic))
    throw new Error(`not a ${pin.path.slice(-3)} (LFS pointer?) ${pin.path}`);
}

async function download(pin) {
  const dest = join(RAW, pin.path);
  if (existsSync(dest) && !force) {
    verify(readFileSync(dest), pin);
    return dest;
  }
  const res = await fetch(pin.url);
  if (!res.ok) throw new Error(`fetch ${pin.url} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  verify(buf, pin);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, buf);
  return dest;
}

function pack() {
  for (const pin of PINS) {
    if (only && !pin.path.includes(only)) continue;
    const ship = pin.kind === 'leaf' || (pin.kind === 'bark' && PACK_BARK.includes(pin.set));
    if (!ship) continue;
    const src = join(RAW, pin.path);
    if (!existsSync(src)) throw new Error(`run without --pack-only first: missing ${pin.path}`);
    const name = pin.kind === 'leaf' ? `${pin.name}.png` : pin.path.split('/').pop();
    const dest = join(PUB, pin.kind === 'leaf' ? 'leaves' : 'bark', name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, readFileSync(src));
  }
}

async function main() {
  if (!packOnly) {
    let n = 0;
    for (const pin of PINS) {
      if (only && !pin.path.includes(only)) continue;
      await download(pin);
      n++;
    }
    console.log(`fetch_eztree: verified/downloaded ${n} file(s) -> assets/raw/eztree`);
  }
  pack();
  const packed = PINS.filter((p) => (p.kind === 'leaf' || PACK_BARK.includes(p.set)) && (!only || p.path.includes(only)));
  console.log(`fetch_eztree: packed ${packed.length} file(s) -> public/eztree`);
}
main().catch((e) => { console.error(`fetch_eztree: ${e.message}`); process.exit(1); });
