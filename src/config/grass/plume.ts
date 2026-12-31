/* plume.ts - CP2.6/CP2.7 grass-plume knobs (docs/realism/R2_grass.md CP2.6).
 *
 * `card` drives the boot bake (plumeCardBake.ts): a 128x256 alpha card of a seed
 * spike drawn as `ellipses` soft ellipses with semi-axes `axX` x `axY` (fractions
 * of the card), walking up the card with a hashed sideways sway of +-`spread`.
 * CP2.7 adds the species knobs (stalkM, cardWM/HM, swayK, transmit) here.
 * Units: fractions of the card, linear colour. */

export interface PlumeCardTuning {
  ellipses: number;
  /** semi-axis along card x (128 px wide): 0.06 ~ 7.7 px. */
  axX: number;
  /** semi-axis along card y (256 px tall): 0.03 ~ 7.7 px. */
  axY: number;
  /** sideways sway half-range in card uv. */
  spread: number;
  colour: [number, number, number];
}

export interface PlumeTuning {
  card: PlumeCardTuning;
  /** stalk height range, m (the species' stem; config/forbs.ts reads this). */
  stalkM: [number, number];
  /** one card's width/height, m: a narrow seed head, not a banner. */
  cardWM: number;
  cardHM: number;
  /** how much MORE the plume sways than the other forbs (1 = the same). */
  swayK: number;
  /** 0..1: a dry seed head is chaff - the sun goes through it. */
  transmit: number;
  /** beyond this distance the card is painted flat with the baked mean. */
  farM: number;
}

export const PLUME_V1: PlumeTuning = {
  card: {
    ellipses: 60,
    axX: 0.06,
    axY: 0.03,
    spread: 0.18,
    colour: [0.62, 0.55, 0.42]
  },
  /* CP2.7 (docs/realism/R2_grass.md): the brief's numbers, verbatim. */
  stalkM: [0.55, 0.95],
  cardWM: 0.035,
  cardHM: 0.11,
  swayK: 1.4,
  transmit: 0.6,
  farM: 25
};
