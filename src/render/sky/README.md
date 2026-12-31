# src/render/sky

The analytic sky (PW1). Two files, one model:

| Module | Role |
|---|---|
| `skyModel.ts` | pure TS: sun direction from (time of day, latitude, declination), Kasten-Young air mass, atmospheric transmittance -> the sun's hue. No three.js import, tested in Node (`skyModel.test.ts`). |
| `skyDome.ts` | the System that draws `shaders/lib/sky.glsl` on a camera-centred sphere (renderOrder -1, no depth), plus the sun disc, the night stars and the moon. |

## Data layout

Nothing is baked. The sky is evaluated per fragment from uniforms that
`render/light.ts` rewrites from `config/sky.ts` every frame. They are entries of
the shared uniform object (`../shared/uniforms.ts`) that the dome spreads, so the
terrain fog and the dome read the identical instances:

| Uniform | Contents |
|---|---|
| `uSkyParams` vec4 | turbidity, rayleigh, mieCoefficient, mieDirectionalG |
| `uSkyTune` vec4 | sunBrightness, skyExposure, nightAmount, starAmount |
| `uSkyMoon` float | moon disc radiance (a float, so a copy is unavoidable - one per frame, not per material) |

`uSunDir` is the **astronomical** sun. The key light that shades the terrain is
`U.uKeyDir`/`U.uKeyColor` (the moon at night), which is deliberately a different
vector: the disc and the sunset glow must sit where the sun is.

## Tests

`skyModel.test.ts` pins what the eye depends on and a shader cannot show: the
sun is up between 05:19 and 18:41 at the default latitude, due south at noon,
rising north of east at 75.8 deg (45 N, declination +10), unit length
everywhere; air mass is 1 at the zenith, ~26 at the ~1 deg clamp and never NaN
below it; the sun tint is red-dominant
and reddens as the sun falls; `nightFactor` crosses 0.5 at the horizon.

## How to change safely

- The scattering constants in `shaders/lib/sky.glsl` (`SKY_TOTAL_RAYLEIGH`,
  `SKY_MIE_CONST`) are mirrored in `skyModel.ts`. They are the model's physical
  coefficients - if one changes, change both, then re-shoot the `sky_*` poses.
- Time of day stays a fraction of the solar day inside the app; the UI and the
  URL (`?t=`) speak hours and convert at their own edges.
- PW4 clouds go *inside* `lib/sky.glsl` (coverage/density uniforms), so the
  dome, the fog and the cloud shadows keep sharing one sky.
