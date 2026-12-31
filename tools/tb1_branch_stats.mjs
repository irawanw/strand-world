/* tb1_branch_stats.mjs (TB1, throwaway tool) - the planner's wire test: grow
 * oak_medium TWO ways and print the longest branches per level.
 *   A: our hero path - presetFromJson mapping + applyPreset (treePresets.ts)
 *   B: ez-tree's OWN preset load - tree.options.copy(presetJson)
 * If A grows long, near-zero-radius last-level branches that B does not, the
 * mapping is the bug. Run: npx esbuild src/render/scatter/treePresets.ts
 * --bundle --format=esm --external:three --external:@dgreenheck/ez-tree
 * --outfile=/tmp/treePresets.mjs && node tools/tb1_branch_stats.mjs [preset.json]
 * Needs three + ez-tree resolvable from the repo root. */
import fs from 'node:fs';
import { applyPreset } from '/tmp/treePresets.mjs';

// ez-tree's texture module loads PNG/JPEGs at module-eval time (TextureLoader
// -> document). Node has no DOM; a stub element is enough - nothing decodes.
globalThis.document = {
  createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} })
};
const { Tree, BarkType, LeafType, Billboard } = await import('@dgreenheck/ez-tree');

const jsonPath = process.argv[2] ?? 'src/assets/hero/oak_medium.json';
const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

/** The mapping heroAssets.presetFromJson runs, copied here VERBATIM (this file
 * is a diagnostic - if the two ever drift, this test lies; keep in sync). */
function presetFromJson(raw, name, species, ls, rs, bark) {
  const p = JSON.parse(raw);
  const at = (o, k) => o[k] ?? 0;
  const lv = (o, f) => [at(o, '0') * f, at(o, '1') * f, at(o, '2') * f, at(o, '3') * f];
  const cv = (o) => [at(o, '0'), at(o, '1'), at(o, '2')];
  const kv = (o) => [at(o, '1'), at(o, '2'), at(o, '3')];
  return {
    name, seed: p.seed, species,
    length: lv(p.branch.length, ls),
    // trunk-only radius scale (TB1 wire fix) - keep in sync with presetFromJson
    radius: [at(p.branch.radius, '0') * rs, at(p.branch.radius, '1'), at(p.branch.radius, '2'), at(p.branch.radius, '3')],
    children: cv(p.branch.children), angle: kv(p.branch.angle), start: kv(p.branch.start),
    leaves: p.leaves.count, leafSize: p.leaves.size * ls, bark
  };
}

function grow(label, fn) {
  const t = new Tree();
  const stats = [];
  const orig = t.generateBranch.bind(t);
  t.generateBranch = (b) => {
    stats.push({ level: b.level, length: b.length, radius: b.radius });
    return orig(b);
  };
  fn(t);
  t.generate();
  const bb = t.branchesMesh.geometry.boundingBox;
  const byLevel = new Map();
  for (const s of stats) {
    const a = byLevel.get(s.level) ?? [];
    a.push(s);
    byLevel.set(s.level, a);
  }
  console.log(`== ${label}: ${stats.length} branches, box y ${bb ? bb.max.y.toFixed(1) : '?'} m`);
  for (const [lvl, arr] of [...byLevel].sort((a, b) => a[0] - b[0])) {
    const top = [...arr].sort((a, b) => b.length - a.length).slice(0, 4);
    const minR = Math.min(...arr.map((s) => s.radius));
    console.log(`  L${lvl} n=${arr.length} topLen ${top.map((s) => s.length.toFixed(2)).join(',')} m  minR ${minR.toFixed(3)} m`);
  }
  return t;
}

grow('A hero mapping (ls .21 rs .34)', (t) => {
  applyPreset(t.options, presetFromJson(JSON.stringify(j), 'hero_oak', 'broadleaf', 0.21, 0.34, [0.5, 0.4, 0.3]),
    BarkType, LeafType, Billboard);
});
grow('B library copy()', (t) => t.options.copy(j));
