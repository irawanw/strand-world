# Methods adopted from Petalwake (study 2026-11-10)

Source: <https://github.com/jjcm/petalwake> (MIT, Jacob Miller 2026), a three.js r187 WebGL2
flying game over a meadow island, written by Claude Fable 5.2. Same engine and same problem
as STRAND (CDLOD terrain, GPU meadow, HDR post), so its shader methods drop into our files.
Its LOOK is not our target: it is bright and stylised (saturated cosmos, flat-shaded grass).
We take the methods, never the palette or the art. Its code is MIT: a snippet adapted from it
carries the line `// adapted from petalwake (MIT), <file>` above it.

The repository was cloned read-only for study at `$CLAUDE_JOB_DIR/tmp/ext/petalwake` (not in
our tree, never run). Nothing from `assets/` is copied: its textures and models are
AI-generated (fal PATINA, Meshy) and our ASSETS.md rule is CC0 scans only.

## 1. What we already have (do not rebuild)

| Petalwake | STRAND today |
|---|---|
| Texture array for all ground layers (`DataArrayTexture`, colour+height / normal+roughness) | `render/materials/materialArrays.ts`, `config/materials.ts` |
| Stochastic tiling (Heitz-Neyret / Mikkelsen) | `lib/hextile.glsl` (w^7 x luminance) |
| Height blend between layers | `lib/ground.glsl` (McCutcheon), `uMatHBlend` |
| CDLOD quadtree, morph | terrain system (P1.4) |
| Cascaded sun shadow | they have NONE for the world (baked map + a rider-only map); ours is better (R1) |
| 13-tap Jimenez downsample + tent upsample bloom | CP1.11b |
| ACES fitted, sRGB in the composite | CP1.10 |

## 2. What we adopt, and where it goes

| # | Method (Petalwake file) | Why it helps us | Goes to |
|---|---|---|---|
| A | Bloom prefilter guard: `if (any(isnan(c)) \|\| any(isinf(c))) c = 0; c = min(c, 60)`, luminance soft knee (`pipeline.js` DOWN pre) | Kills the user's far white-blob ring (fireflies from a bad pixel become a 5-level halo) | R1 CP1.11c |
| B | Output dither: `col += (ign(gl_FragCoord.xy + frame) - 0.5) / 255.0` after sRGB (`pipeline.js` FINAL) | Removes sky banding from the 8-bit canvas, 1 ALU | R1 CP1.12 |
| C | Sky-visibility AO from horizon angles: `ao = 1 - mean_d(sin(atan(tanH_d)))` (`bake.py bake_ao`) | Reuses the CP1.8 bake (already correct, already in memory) for the AMBIENT term: hollows and slope feet read darker, for one texture fetch | R1 CP1.9s (replaces the parked CP1.9) |
| D | Height-aware hex weights: `w = w^4 * (0.06 + h^3)` with `h` = the layer's own height map (`terrain.js sampS`) | A stone or a tuft comes whole from ONE copy; seams run along the gaps, not through the stones. Ours weights by luminance, which cuts stones in half at a seam | R3 CP3.9b |
| E | Detail over mean: `albedo = tint * (tex / mean(tex))` + the same texture at two scales (2.3 m and 9.7 m) (`terrain.js` meadow floor) | The colour stays the config's (the "keep the colour" rule), the scan only adds detail; the two scales break the repeat at 20-200 m | R3 CP3.9c |
| F | Far sward stand-in: beyond the grass, the terrain is not a flat wash but tussocks and hollows: `far *= 0.70 + 0.62 * mott` from three lookups of ONE baked noise texture at 0.55 / 1.7 / 9 per metre, plus a far flower tint that converges with distance (`terrain.js`) | The h1/ug1 far meadow shows flat camo blobs today; the reference far meadow is mottled with flower colour | R3 CP3.9c |
| G | Constant-cover flower thinning: density `N0 * (D0/d)^1.5`, size `(d/D0)^0.75`, a flower sinks into the ground as the distance threshold passes its rank (`meadow.js` header) | Cover and colour never drop at a distance band: the no-pop rule for flowers by construction | R8 CP8.7b (audit, adopt if our fade loses cover) |
| H | Spectral height fog: closed-form optical depth through exponential height fog, extinction `exp(-od * (0.52, 0.86, 1.32))`, in-scatter = the sky colour in the view direction (`common.js applyAtmosphere`) | Distance turns blue-grey the way the refs do, without a LUT; 10 ALU | R9 CP9.1 |
| I | Sun forward-scatter in the sky: `halo * (0.20 m^7 + 0.28 m^40 + 1.4 m^600) * (0.55 + 0.9 hz)`, `m = max(dot(d, sun), 0)`, `hz = (1 - y)^5`; sky 14 % darker opposite the sun (`common.js skyBase`) | The bright soft glow round the sun in fab_01/03 without bloom doing it | R9 CP9.2 |
| J | Screen-space god rays: 28 taps toward the sun's screen point, only sky pixels (depth = far) feed them, interleaved-gradient jitter, decay 0.955 (`pipeline.js RAYS`) | Shafts through crowns at f1 when looking toward the sun; half-res, <= 0.4 ms | R9 CP9.2b |

Not adopted, and why:
- **AI-generated materials and models** (fal PATINA `fal-ai/patina/material` for seamless PBR
  with height + roughness, Meshy image-to-3D for props). Useful tools, but they need paid API
  keys and break the CC0-only rule. Parked: only if the user asks (README section on assets).
- **Baked world sun shadow** (`bake_shadow`): our cascades do it live and correctly; a baked
  map is wrong the moment the sun moves.
- **Motion blur, lens distortion, chromatic fringe, vignette**: a flying game's effects; the
  references are still photos with none of them.
- **Their palette** (`meadowTint`, `flowerPetal`): stylised; our colours come from the refs.

## 3. Formulas (copy exactly; each is used by one checkpoint)

**A. Bloom prefilter guard (per tap, before the knee).**
```glsl
vec3 bloomSafe(vec3 c) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);   // a broken pixel never blooms
  return min(max(c, vec3(0.0)), vec3(uClamp));            // uClamp = post.bloom.clampLinear
}
```
Karis average on the FIRST downsample only (the one that reads the scene): weight each of the
13 taps by `1.0 / (1.0 + luma(tap))` and divide by the weight sum. This is what stops a single
very bright pixel (a firefly) from becoming a blob; later levels use the plain weights.

**B. Dither** (after `linearToSrgb`, last line of the composite):
```glsl
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
col += (ign(gl_FragCoord.xy + float(uFrame % 64)) - 0.5) / 255.0;
```

**C. Sky visibility from the horizon map.** For the 8 baked tangents `t_d` (already stored as
`tan/4` in uHorizonA/B): `sinE_d = t_d / sqrt(1 + t_d^2)`; `vis = 1 - mean_d(max(sinE_d, 0))`;
`ao = mix(1.0, vis, uSkyAo.x)`; it multiplies the AMBIENT (hemi) term only, never the sun key.

**D. Height-aware hex weights** (replaces the luminance factor):
```glsl
vec3 w = baryWeights;            // the three hex weights, sum 1, before sharpening
w *= w; w *= w;                  // ^4
vec3 h = vec3(h1, h2, h3);       // the layer's height channel at the three sampled uvs
w *= uHexH.x + h * h * h;        // uHexH.x = 0.06: the floor that keeps a flat layer blending
w /= (w.x + w.y + w.z);
```

**E. Detail over mean.** `uMatAvgCol[layer]` is the layer's mean LINEAR colour (we already
have it). `detail = tex.rgb / uMatAvgCol[layer]` (mean 1.0), `albedo = uTint[layer] * detail`.
Two scales: `detail = mix(detailAt(uv / 2.3), detailAt(uv / 9.7 + 0.37), 0.45)`.

**F. Far sward mottle** (from ONE 256 px tileable RGBA noise texture baked at boot, never hash
noise in the fragment: the no-procedural-stack rule allows texture lookups):
```glsl
vec4 nA = ntexA(P.xz * 1.7 / 256.0);   // ~10 m tussock fields
vec4 nB = ntexA(P.xz * 9.0 / 256.0);   // ~2 m
float mott = ntexA(P.xz * 0.55 / 256.0).r * 0.5 + nA.b * 0.3 + nB.a * 0.2;
far *= 0.70 + 0.62 * mott;             // tussocks and hollows
```
`ntexA(p)` = two lookups at unrelated scale and angle, contrast restored:
`clamp(0.5 + (ntex(p) * 0.62 + ntex(R * p * 0.7317 + 31.7) * 0.38 - 0.5) * 1.37, 0, 1)`,
`R = mat2(0.7986, -0.6018, 0.6018, 0.7986)`. Two lookups at unrelated periods never repeat
visibly.

**H. Spectral height fog** (camera at height `yc`, density `a`, falloff `b`, ray length `d`,
direction `dir`):
```glsl
float c0 = a * exp(-max(yc, 0.0) * b);
float t  = dir.y * b;
float od = c0 * (abs(t) > 1e-5 ? (1.0 - exp(-d * t)) / t : d);   // closed-form optical depth
vec3 ext = exp(-od * vec3(0.52, 0.86, 1.32));                     // blue scatters first
vec3 ins = skyBase(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.5 + 0.035, dir.z)));
col = col * ext + ins * (1.0 - ext);
```

**J. God rays** (half-res pass, 28 taps, `uSun.xy` = sun in uv, `uSun.z` = facing 0..1):
```glsl
vec2 stepv = (uSun.xy - vUv) / 28.0 * 0.85;
vec2 uv = vUv + stepv * ign(gl_FragCoord.xy + fract(uTime * 0.37) * 37.0);
float acc = 0.0, decay = 1.0;
for (int i = 0; i < 28; i++) {
  vec2 q = clamp(uv, 0.0, 1.0);
  float sky = step(0.99999, texture(uDepth, q).r);          // only open sky feeds the shafts
  acc += sky * min(luma(texture(uScene, q).rgb), 6.0) * decay;
  decay *= 0.955; uv += stepv;
}
rays = acc / 28.0 * exp(-length((uSun.xy - vUv) * vec2(uAspect, 1.0)) * 1.6) * uSun.z;
// composite: col += rays * uRaysK * uSunColor   (uRaysK ~0.085)
```
