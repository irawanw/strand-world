/* sound.ts - DATA: what the world sounds like.
 * Purpose: the recordings (assets/sound, cut by tools/bake_sounds.py), how loud each is, who sings where and when.
 * Units: seconds, metres, gains as factors, hours of the day.
 * How to change safely: `takes` and `slotS` say how a file is cut: change them together with the tool's table. */
export interface Recording { readonly file: string; readonly takes: number; readonly slotS: number }
export type Footing = 'sand' | 'grass' | 'gravel' | 'rock' | 'soil' | 'water';

export const STEP_SOUNDS: Readonly<Record<Footing, Recording & { readonly gain: number }>> = {
  sand: { file: 'step_sand', takes: 12, slotS: 0.5, gain: 0.62 },
  grass: { file: 'step_grass', takes: 12, slotS: 0.5, gain: 0.5 },
  gravel: { file: 'step_gravel', takes: 10, slotS: 0.5, gain: 0.72 },
  rock: { file: 'step_rock', takes: 12, slotS: 0.45, gain: 0.95 },
  soil: { file: 'step_soil', takes: 9, slotS: 0.5, gain: 0.72 },
  water: { file: 'step_water', takes: 8, slotS: 0.6, gain: 0.72 }
};
/** No two steps alike: spread of pitch, loudness (dB) and timing (s), left and right foot; a landing is `land` times as loud. */
export const STEP_V1 = { pitch: 0.07, loudDb: 2.5, lateS: 0.03, side: 0.14, land: 1.7, runMps: 6.5, crouchMps: 2.6, runGain: 1.3, crouchGain: 0.4 } as const;

export interface Bird extends Recording {
  readonly gain: number;
  /** how far off it sings and how high, metres */
  readonly farM: readonly [number, number]; readonly upM: readonly [number, number];
  /** songs in a row from one perch, and the pause between them, seconds */
  readonly songs: readonly [number, number]; readonly restS: readonly [number, number];
  /** how often it is the one that sings: under trees, over open grass, at the sea */
  readonly wood: number; readonly open: number; readonly sea: number;
  /** metres a second while it calls: birds of the air */
  readonly driftMps?: number;
}
const song = { gain: 1, farM: [14, 60], upM: [3, 11], songs: [2, 6], restS: [3.5, 9], sea: 0 } as const;
export const BIRDS = {
  blackbird: { ...song, file: 'bird_blackbird', takes: 7, slotS: 4.2, wood: 1, open: 0.3 },
  robin: { ...song, file: 'bird_robin', takes: 8, slotS: 3.6, wood: 1.2, open: 0.25 },
  wren: { ...song, file: 'bird_wren', takes: 2, slotS: 8.4, gain: 0.7, songs: [1, 2], restS: [8, 16], wood: 0.7, open: 0.2 },
  chaffinch: { ...song, file: 'bird_chaffinch', takes: 4, slotS: 3, wood: 1, open: 0.15 },
  greatTit: { ...song, file: 'bird_greatTit', takes: 7, slotS: 4.4, gain: 0.7, wood: 0.8, open: 0.15 },
  whistler: { ...song, file: 'bird_whistler', takes: 5, slotS: 2, gain: 0.9, restS: [3, 8], wood: 1.3, open: 0.9 },
  gull: { ...song, file: 'bird_gull', takes: 6, slotS: 1.3, farM: [35, 120], upM: [15, 40], songs: [2, 5], restS: [0.9, 3],
    wood: 0, open: 0, sea: 2.5, driftMps: 7 },
  buzzard: { ...song, file: 'bird_buzzard', takes: 6, slotS: 1, gain: 0.8, farM: [60, 150], upM: [40, 80], restS: [2, 5], wood: 0.1, open: 0.3, driftMps: 5 }
} as const satisfies Readonly<Record<string, Bird>>;
export type BirdId = keyof typeof BIRDS;

/** Who lives where: between the tropics, and everywhere else. */
export interface Soundscape { readonly birds: readonly BirdId[]; readonly night: string; readonly nightGain: number }
export const SOUNDSCAPES: Readonly<Record<'tropic' | 'mild', Soundscape>> = {
  tropic: { birds: ['whistler', 'greatTit', 'blackbird'], night: 'bed_frogs', nightGain: 0.34 },
  mild: { birds: ['blackbird', 'robin', 'wren', 'chaffinch', 'greatTit', 'gull', 'buzzard'], night: 'bed_crickets', nightGain: 0.2 }
};
export const TROPIC_DEG = 23.5;

/** Birds: loudness, seconds between two singers in a full wood in the best hour, how many at once; share singing by the hour;
 * share on bare sand; they are not heard from above `skyM`. */
export const BIRDS_V1 = { gain: 1.25, everyS: 7, atOnce: 3, bare: 0.04, grass: 0.35, skyM: [50, 220], besideM: 9,
  hours: [[4.5, 0], [5.5, 1], [8.5, 0.9], [11, 0.5], [15, 0.4], [17.5, 0.75], [19, 0]] } as const;
/** Night insects: gone by `skyM` above the ground, hardly any over bare land. */
export const NIGHT_V1 = { skyM: [20, 120], bare: 0.08, sunUp: [-0.16, -0.02] } as const;

/** Wind, per m/s of the wind at the ear: low body, airy middle, and the hiss of grass and leaves. */
export const WIND_SOUND_V1 = {
  calmMps: 1.2, stormMps: 24, gain: 0.34, body: { hz: 150, perMps: 9 }, air: { hz: 300, perMps: 42, share: 0.5 }, leaves: { hz: 3600, share: 0.17, bare: 0.12 },
  /** random swell on top of the gusts: size, seconds */
  swell: 0.45, swellS: 2.6,
  /** rushing past: share of the flying speed heard as wind; more wind high above the ground, m/s at `highM` */
  rush: 0.16, rushMaxMps: 13, highMps: 5, highM: 250
} as const;
/** The sea: rings searched for water, loudness beside it, metres over which it fades. */
export const SURF_V1 = { file: 'bed_surf', gain: 0.8, side: 0.45, ringsM: [8, 25, 55, 100, 170, 280, 420], heardM: 70, dullM: 240 } as const;
/** Loudness of everything, and seconds the sound takes to come and go. */
export const MASTER_V1 = { gain: 0.85, fadeS: 0.6 } as const;
