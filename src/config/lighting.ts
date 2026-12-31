/* lighting.ts - light rig tunables (P1.7; analytic sun).
 * Purpose: one source for the numbers `render/light.ts` turns into the key
 * light, the hemisphere ambient, the tone-mapping exposure and the fog density.
 * The sky itself (colour, sun position) is config/sky.ts, not here: this file
 * only decides how strongly the sky is allowed to light the world.
 * Units: intensities are dimensionless multipliers on linear colours; fog
 * density is 1/m for the exp2 fog in `shaders/lib/fog.glsl`; exposures are
 * renderer.toneMappingExposure multipliers.
 * Invariants: `day` is in [nightFloor, 1]; nightFloor > 0 so a moonlit scene
 * never goes fully black; exposureNight >= exposureDay (the night shot has to
 * stay readable - the agreed "night is an exposure problem, not a lighting
 * one").
 * How to change safely: every field is live in the lil-gui panel; the rig
 * re-reads LIGHT_V1 every frame, so edits apply at once and re-tint every shot.
 * The sun's HUE comes from the atmosphere (skyModel.sunTint), so `sunIntensity`
 * only scales it - do not add a sun colour swatch back here. */
export const LIGHT_COLORS = {
  /** Hemisphere sky ambient at full day (linear hex). */
  ambientDay: 0x9db2c8,
  /** Hemisphere sky ambient at night: deep blue moonlight. */
  ambientNight: 0x2a3a5c,
  /** Hemisphere ground bounce at full day (albedo of the terrain palette). */
  groundDay: 0x3a4238,
  /** Hemisphere ground bounce at night. */
  groundNight: 0x171d26,
  /** Moonlight tint (cool blue-white). */
  moon: 0xbcd0ff
} as const;

export interface LightTuning {
  /** Direct sun multiplier on the atmospheric tint at full day. */
  sunIntensity: number;
  /** Direct moon multiplier on LIGHT_COLORS.moon when the sun is down. */
  moonIntensity: number;
  /** Hemisphere ambient multiplier on the day/night ambient colours. */
  hemiIntensity: number;
  /** CP10: linear mean ground albedo (unitless, 0..1) measured from the terrain
   *  albedo palette at flyA/hill. Feeds the sun-bounce fill of uGroundColor:
   *  groundBounce = keyColor * max(sunDir.y, 0) * groundAlbedo * bounceK. */
  groundAlbedo: number;
  /** CP10: dimensionless gain on the Lambert sun-bounce fill (1 = physical). */
  bounceK: number;
  /** exp2 fog density, 1/m. Opacity is 1-exp(-(d*density)^2). */
  fogDensity: number;
  /** Height fog (`shaders/lib/fog.glsl`): the density above is multiplied
   * by exp(-(h - fogBaseY)/fogHeightScaleM), h = the mean altitude of the eye
   * and the shaded point, clamped to [0,1]. So sea-level valleys keep their
   * mist while a 400 m ridge reads clear. `fogBaseY` metres,
   * `fogHeightScaleM` = e-folding height in metres (the shader clamps it to
   * >= 1 m so a GUI zero cannot produce a NaN). */
  fogBaseY: number;
  fogHeightScaleM: number;
  /** How fast light rises with sun elevation: day = clamp(sinEl*ramp + bias). */
  dayRamp: number;
  /** Day factor at the horizon (sinEl = 0). */
  dayBias: number;
  /** Minimum day factor: moonlit night, never black. */
  nightFloor: number;
  /** How much of the physical transmittance hue the sun keeps: 1 = deep orange
   * at noon (Mie-dominated), 0 = a white sun with no sunset colour at all. */
  sunTintStrength: number;
  /** renderer.toneMappingExposure at full day / at night. */
  exposureDay: number;
  exposureNight: number;
}

/** The `fog` group (RL2.11d, planner 00:34): how the fog COLOUR reads the cloud
 * sheet. 'mean' (default) = the sheet's low-pass mean, i.e. the cloud COVER: a
 * fogged far-ground pixel is one dot of a grazing ray, so cloud DETAIL inside the
 * fog colour reads as a lattice, not as weather (the c1 dotted square, RL2.11c -
 * 81 % of it owned by `?tk=FOG`). 'full' = the old behaviour, the full sheet,
 * which is what `?tk=FOGCLOUD` arms for the A/B. Read by render/light.ts into
 * `uFogCloudMean`; the sky dome and the sea keep the full sheet - they ARE the
 * cloud, not haze in front of something else. */
export interface FogTuning {
  cloudInFog: 'mean' | 'full';
}

export const FOG_V1: FogTuning = {
  cloudInFog: 'mean'
};

/** Fog at 2 km is 20% opaque, 6 km 66%, 12 km 95% - several ridge layers stay
 * readable out to the 12 km view distance. Sun/moon intensities are tuned so a
 * lit albedo lands near 1.0 through ACES at noon. */
export const LIGHT_V1: LightTuning = {
  sunIntensity: 2.2,
  moonIntensity: 0.35,
  hemiIntensity: 1.05,
  groundAlbedo: 0.18,
  bounceK: 1.2,
  fogDensity: 0.000109,
  fogBaseY: 0,
  fogHeightScaleM: 260,
  dayRamp: 2,
  dayBias: 0.4,
  nightFloor: 0.1,
  sunTintStrength: 0.75,
  exposureDay: 1,
  exposureNight: 2.2
};
