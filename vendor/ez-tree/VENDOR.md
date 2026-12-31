# ez-tree v2.0.0 (vendored)

Source: https://github.com/dgreenheck/ez-tree at commit
`9eac30e99696b53a85e425d22e51aa0a7501705a` ("Release v2.0.0 (#46)", 2026-07-16,
MIT - LICENSE alongside). Not on npm (npm still carries 1.1.0).

Contents: `ez-tree.es.js` + `ez-tree.es.d.ts` = `npm ci && npm run build:lib`
(vite lib build) of that commit, byte-for-byte from its `build/`; `presets/*.json`
= `src/lib/presets/` as shipped (also inlined in the bundle - the JSONs are here
so the habitat table can read them as data).

Why vendored: the brief (docs/arch/TE1_BRIEF.md) pins the exact sha and the build
runs offline (the 3060 builds too), so a git dependency would need network at
install on both boxes. Re-vendor: clone at the sha, build the lib, copy these
five + the 16 JSONs. Textures are NOT here - `node tools/fetch_eztree.mjs`
(CC0 ambientCG, pinned sha256, -> public/eztree/).

API notes (breaking vs 1.1): textures are caller-supplied (`options.bark.maps`,
`options.leaves.map`); BarkType/LeafType enums are gone; `bark.textureScale.x`
is wraps per unit radius; `Tree.createGeometry(detail)` returns raw
`{branches, leaves}` per LOD level from ONE skeleton (no silhouette change).
