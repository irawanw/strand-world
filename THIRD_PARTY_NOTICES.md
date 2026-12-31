# Third-party notices

Permissive-licensed sources we read and **port** algorithms from (planner rule
2026-10-29: "port from good quality terrain instead of inventing"). We never
adopt a foreign runtime: every ported file says which upstream file and revision
it came from, keeps the upstream copyright notice below, and is re-expressed in
our engine (our CDLOD, `HeightV1`, the shared `U` uniforms, our fog/tonemap).

`vendor/` holds the pinned checkouts we read from. It is gitignored and not built
or shipped; re-fetch with the URL in each row.

## ZyFou/ProceduralTerrains

- License: MIT (Copyright (c) 2026 ZyFou) — `vendor/ProceduralTerrains/LICENSE`
- Pinned revision: `8349b2c8c8637f355bfe17e01c76807d41994407`
- Fetch: `curl -sL https://github.com/ZyFou/ProceduralTerrains/archive/8349b2c8c8637f355bfe17e01c76807d41994407.tar.gz`

| Upstream file | Ported into | What we took |
|---|---|---|
| `src/engine/terrain/noise/noiseTypes.js` (`terrace` modifier, `terraceMod`) | `src/world/height/strata.ts` | the terrace quantiser: `t = h*steps`, `s = smoothstep(0.5 - smoothness*0.5, 0.5 + smoothness*0.5, fract(t))`, `terr = (floor(t) + s)/steps`, blended by `strength * mask`; re-expressed in metres (`t = h / bench`, `terr * bench`) |
| `src/engine/terrain/noise/noisePresets.js` (`geologicalHybrid`, `canyonTerraces`) | `src/config/terrain.ts` (`STRATA_V1`) | the tuned parameter set: terrace `count 7`, `smoothness 0.34`, `strength 0.68`, `heightScale 620` (our `reliefRefM 600`) |
| `src/engine/terrain/noise/noisePresets.js` (`geologicalHybrid.terrainParams`) | `src/config/terrain.ts`, `src/shaders/terrain.frag.glsl` | the material's rock ramp `rockSlopeLo 0.34 / rockSlopeHi 0.64` on `1 - normal.y` |

Ours, not theirs (do not attribute upstream): `fitAmp` (the per-LOD band-limit a
morphing CDLOD needs — the source has no LOD), the slope × area mask inputs, and
deriving the bench phase in the shader from `worldY / bench`.

## mmikk/hextile-demo

- License: MIT (Copyright (c) 2022 mmikk) — `vendor/hextile-demo/LICENSE`
- Pinned revision: `43c3ed7e18e1e4539fa9323f72d5e2a65147ebb3`
- Fetch: `curl -sL https://github.com/mmikk/hextile-demo/archive/43c3ed7e18e1e4539fa9323f72d5e2a65147ebb3.tar.gz`
- Technique: Mikk Mikson, "Practical Real-Time Hex-Tiling", JCGT 2022.

| Upstream file | Ported into | What we took |
|---|---|---|
| `hextile-demo/hextiling.h` (`TriangleGrid`, `GetTriangleCentroid`, `RotHash`, `hex2colTex` weight math) | `src/shaders/lib/hextile.glsl` (`hexGrid`, `hexCen`, `hexRot`, `hexFrame`) | the triangle-grid anti-repeat: three hash-rotated/offset copies of one tile blended by `g_exp = 7` weights times a `fallOffContrast = 0.6` luminance term; HLSL → GLSL ES 1.0 |

Ours, not theirs (do not attribute upstream): `hexUvScale` (the reference ties the
hex cell to the tile size because `st` is both lattice and sampled uv; we decouple
them so a cell can be N tiles wide), dropping `SampleGrad`/`ddx`/`ddy` (no
`textureGrad` in our GLSL; every rotation is orthonormal so the gradient magnitude
that picks the mip is unchanged), `ProduceHexWeights` and `Gain3` (unused here).

## Humpalumps/Ultra-Water (vendored, shipped)

- License: MIT (Copyright (c) 2026 Humpalumps) — copy kept next to the file at
  `src/third_party/ultra-water/LICENSE`
- Pinned revision: `ce9248fa20af` (2026-10-28)
- Fetch: `git clone https://github.com/Humpalumps/Ultra-Water && git -C Ultra-Water checkout ce9248fa20af`
  (the planner's clone lives at `~/voxel_3js/ultra-water`; not vendored under `vendor/`)

| Upstream file | Ported into | What we took |
|---|---|---|
| `src/water/OceanSim.js` | `src/third_party/ultra-water/OceanSim.ts` | the whole Tessendorf FFT ocean: JONSWAP + swell spectrum init, the 300 s phase-quantised loop, the 16-stage Stockham radix-2 inverse FFT over four cascades stacked in one 256×1024 atlas, and the assemble pass that writes displacement (with the choppy Jacobian/turbulence channel) and slope + slope² textures. GLSL copied verbatim (verified byte-for-byte against upstream); JS → TS types only. |
| `src/engine/fullscreen.js` (`FULLSCREEN_VERT`, `rawPass`, `FullscreenQuad`) | same file (inlined) | the one-big-triangle fullscreen pass, so this directory holds exactly the files we ship. |
| `src/water/OceanSurface.js` (geometry + the inline `oceanSurface.vert/frag` GLSL) | `src/third_party/ultra-water/OceanSurface.ts` (geometry only) | the polar wave grid — `INNER..OUTER` rings x angular segments, nine radii per ring, the outer ring + skirt, re-centred on the camera XZ, `uGridScale` pushing the whole net out so no vertex sits under the eye — and the vertex displacement we re-implemented in `src/shaders/water.vert.glsl`: three cascade taps band-limited to the local vertex spacing, summed through `cascadeDamp(depth)`. |

Port edits (listed in the file header too): TS types; `N`/`CASCADE_LENGTHS`/`OceanParams`
exported; `setSeed()` so our world seed decides the chop (AGENTS.md determinism); a
structural `SimTimer` instead of their `gpuTimer`; `dispose()` (their app leaks the targets).

Ours, not theirs: everything that READS the result — `src/render/water/oceanSim.ts`
(wind → spectrum, the re-spectrum thresholds) and the sea shading in
`src/shaders/water.frag.glsl` (our Fresnel/sky/cloud/fog/glint/rain, our Cox–Munk
sub-texel roughness folded into the glint lobe). PX1 took their GEOMETRY and vertex
displacement (the polar grid, the band-limited cascade taps, `cascadeDamp`, `uGridScale`)
into `src/shaders/water.vert.glsl`; their shading model (LEAN GGX, Jacobian foam, planar
reflections, shore eikonal) is still not shipped — PO3/PO4.

## lovisdotio/cloud-lab (vendored port, shipped)

- License: MIT (Copyright (c) 2026 Lovis Odin) — copy kept next to the port at
  `src/render/clouds/lab/LICENSE`
- Pinned revision: `ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3`
- Fetch: `git clone https://github.com/lovisdotio/cloud-lab && git -C cloud-lab checkout ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3`

| Upstream file | Ported into | What we took |
|---|---|---|
| `engine/cells.dat` | `src/render/clouds/lab/cells.dat` | the 96³ RGBA noise tile, byte-for-byte |
| `engine/volume.glsl` | `src/shaders/cloudlab/volume.glsl` | the cloud volume fields and `structure()` family recipes |
| `engine/bake.glsl` | `src/shaders/cloudlab/bake.glsl` | the field/light 3D bakes, four z-slices per draw through MRT |
| `engine/library.mjs` | `src/render/clouds/lab/cloudLabCatalog.ts` | cloud family spans, centres and extinction constants |
| `engine/forms.mjs` | `src/render/clouds/lab/cloudLabForm.ts` | seeded ellipsoid form scaffold and its deterministic generator |
| `engine/trace.glsl` | `src/shaders/cloudlab/layer.glsl` | the volumetric ray march and lighting, rewritten as one upper-hemisphere equirect cloud map (premultiplied radiance + transmittance) driven by STRAND's `U` light/sky uniforms |
| `engine/index.mjs` | `src/render/clouds/lab/cloudLabGpu.ts`, `cloudLabGlDevice.ts`, `cloudLabSystem.ts` | WebGL2 volume pass orchestration, adapted to a three `WebGLRenderTarget`, STRAND's shared `U` slots and a rate-limited bake/trace policy driven by `src/config/cloudLab.ts` |
| `engine/{volume,bake,trace}.glsl` (WGSL twin) + `sky.glsl` | `src/shaders/cloudlab/webgpu*.wgsl`, `src/render/clouds/lab/cloudLabWebGpu.ts` (`StorageTexture`) | the same volume structures, density/light bakes, mip chain, ray march and sky-haze colour translated for WebGPU compute; three's Sky radiance formula copied into WGSL for the haze term |

Ours, not theirs: the sky composite and directional mapping in
`src/shaders/lib/clouds.glsl` (`cloudLabUV` / `cloudLabOverSky`), the weather/light
coupling from STRAND's shared light rig, and the fallback to the old flat sheet
when `uCloudLabOn` is 0 or when the layer fails to build.

## @dgreenheck/ez-tree (npm, shipped)

- License: MIT (Copyright (c) Daniel Greenheck) - `node_modules/@dgreenheck/ez-tree/LICENSE`
- Pinned version: `1.1.0` (npm, verified 2026-10-31)
- Fetch: `npm i @dgreenheck/ez-tree@1.1.0`; imported only by
  `src/render/scatter/bushAssets.ts` (and, later, the tree/palm steps V1b/V1c)

Used, not ported: the `Tree` generator turns a parameter block (branch levels,
lengths, leaf count/size, seed) into bark + leaf `BufferGeometry`, which we merge,
flag per-vertex (`aPart`), sink and tint with our own scatter record. The three shrub
variants and their baked atlas are built once at boot; nothing is generated per
instance. The package embeds ~4 MB of CC0-origin bark/leaf textures and decodes them
at import, which is why `bushAssets.ts` is the app's one deferred (dynamic-import)
chunk: it must not sit in the startup path.

## mrdoob/three.js (dependency, one tone curve copied)

- License: MIT (Copyright (c) 2010-2025 three.js authors) — `node_modules/three/LICENSE`
- Pinned version: `0.186.1` (`package.json`), the runtime dependency of the whole app
- Fetch: `npm i three@0.186.1`

| Upstream file | Ported into | What we took |
|---|---|---|
| `src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js` (`ACESFilmicToneMapping`, `RRTAndODTFit`) | `src/shaders/post/tonemap.glsl` (`acesFilmic`, `rrtOdtFit`) | the ACES input/output matrices (r186 values), the RRT+ODT fit constants and the `exposure / 0.6` brighter-environment scale, verbatim, so the post composite is the SAME curve the per-material chunk applies |
| `src/renderers/shaders/ShaderChunk/colorspace_pars_fragment.glsl.js` (`sRGBTransferOETF`) | `src/shaders/post/tonemap.glsl` (`linearToSrgb`) | the sRGB encode (`pow(v, 0.41666) * 1.055 - 0.055` under `12.92 v` below 0.0031308), because the composite is a `RawShaderMaterial` and gets no three prefix |

Ours, not theirs: the CPU twin in `src/render/post/postSystem.test.ts` (written by
row from the same column-major literals, and the place the three pinned values
live), the half-float target + MSAA bookkeeping in `render/post/postSystem.ts`, and
the decision to apply the curve once per frame instead of once per material.

## SamG-Coder/ProcThreeTree (npm `threejs-tree-gen`, shipped)

- License: MIT (Copyright (c) 2026 SamG-Coder and contributors)
- Pinned revision: `e460832d74cbdedc6fceb0bc0d0bb25e31c115d1` (v2.6.1)
- Source: https://github.com/SamG-Coder/ProcThreeTree
- Used for the trees, bushes and flowers. `src/veg/pt/treegenCheap/` holds modified copies of
  its `plants/surfaces.js` and `plants/flowers.js` (adjustable primitive counts).

## SamG-Coder/SmartImposter (ported)

- License: MIT (Copyright (c) 2026 SamG-Coder)
- Source: https://github.com/SamG-Coder/SmartImposter (PR 1 and `463eb02`)
- Ported: the hemi-octahedral frame math, impostor bake, frame march and level-of-detail rules, in
  `src/render/veg/pack/`, `src/rtlab/si/`, `src/lab/oakImpostor.ts`, `src/lab/oakImpostorF1.ts`
  and `src/lab/poc/impostorRung.ts`.

## Advanced Terrain Erosion Filter (ported, shipped) - MPL-2.0

- License: Mozilla Public License 2.0 (full text: `LICENSES/MPL-2.0.txt`)
- Copyright (c) 2025 Rune Skovbo Johansen (original filter); copyright (c) 2026 Luke Mitchell (C# port)
- Source: https://github.com/lpmitchell/AdvancedTerrainErosion
- Ported into `src/world/height/erosion.ts`. That file stays under MPL-2.0 and its source must be
  available to anyone who receives a build; its header lists our changes.

## VictorZakharov/threejs-nanites (ported, lab only)

- License: MIT (Copyright (c) 2026 Victor Zakharov)
- Source: https://github.com/VictorZakharov/threejs-nanites, revision `cde2f4d`
- Ported: leaf reduction order and coverage growth, in `src/lab/tree/lodVolume.ts`.

## whidrubeld/three-map-terrain (ported, offline tool)

- License: MIT (Copyright (c) 2023 Vasilev Gennady)
- Source: https://github.com/whidrubeld/three-map-terrain, revision `5a1c57741d9b`
- Ported: the height tile address and decoder logic, in `tools/bake_dem.mjs`.

## StarKnightt/foggy-pine-trail (techniques)

- License: MIT, as stated in its README (the repository has no licence file)
- Source: https://github.com/StarKnightt/foggy-pine-trail
- Ground and path blending techniques; see `docs/P2_REAL_GROUND.md`.

## jjcm/petalwake (reference)

- License: MIT (Copyright (c) 2026 Jacob Miller)
- Source: https://github.com/jjcm/petalwake; see `docs/realism/ADOPT_PETALWAKE.md`.

## selfshadow/ltc_code (tone curve fit, through three.js)

- Source: https://github.com/selfshadow/ltc_code
- Used: the RRT+ODT fit in `src/shaders/post/tonemap.glsl`. License text:

```
Copyright (c) 2017, Eric Heitz, Jonathan Dupuy, Stephen Hill and David Neubelt.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* If you use (or adapt) the source code in your own work, please include a 
  reference to the paper:

  Real-Time Polygonal-Light Shading with Linearly Transformed Cosines.
  Eric Heitz, Jonathan Dupuy, Stephen Hill and David Neubelt.
  ACM Transactions on Graphics (Proceedings of ACM SIGGRAPH 2016) 35(4), 2016.
  Project page: https://eheitzresearch.wordpress.com/415-2/

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Assets

Textures, models and height data are listed separately in `assets/LICENSES.md`.

## MIT License text

It applies, with the copyright line given in each section, to every project marked MIT above.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
