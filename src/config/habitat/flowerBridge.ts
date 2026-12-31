/* flowerBridge.ts - one composition's forb layers applied to the flower map
 * (docs/G13_HABITAT.md 4 H5, and 3b: "a composition is a list of layers").
 *
 * Purpose: the forb field has always been placed by `FLOWER_COMPOSITION_V1`, a
 * per-species table with its own bands and drift numbers, while the habitat
 * composition says the same thing about the same three plants in the shape the
 * whole habitat model reads (bands, drift, patch, clump, co-location). H5's gate
 * measures the COMPOSITION, so the lab's meadow has to be placed by the
 * composition - otherwise the numbers the tool reads and the numbers the field
 * draws are two documents describing one meadow, which is the drift this whole
 * project exists to stop. This is the one place the two meet: it copies the base
 * map and puts each layer's numbers on the species row of the same name, exactly
 * as grassBridge.ts does for the sward.
 *
 * Inputs: the shipped base map (URL arms already applied), and the composition
 * the lab is wearing, or null.
 * Outputs: a NEW FlowerComposition; `base` is never mutated, so the shipped field
 * keeps its own numbers while the lab runs a different meadow. With `comp` null
 * the SAME object comes back - unarmed means identity, not an equal copy, which
 * is what keeps the golden shots byte-identical.
 * Invariants: a layer whose slot is not a species the map plants is left alone
 * (a bush or a sunk rock has no forb row; bush drifts are H5c). The two bands a
 * forb row cannot carry - `dryness` and `heightM` - are DROPPED, and that is
 * stated rather than hidden: `flowerField`'s product is the four bands it has
 * always multiplied, and widening it would move the shipped field. `colocate`
 * travels with the layer and is read by `flowerField.habitatAt` through the same
 * `colocateGain` the composition's own score uses, so the gate tool and the field
 * apply one rule; `rockBonus` carries the rock gain too and stays unread, exactly
 * as the field's own comment says.
 * How to change safely: a new forb number goes into `SpeciesComposition`,
 * `HabitatLayer`, this file and every composition file in one commit - the bridge
 * test fails until all four agree. */
import type { HabitatComposition, HabitatLayer } from '../../world/habitat/composition';
import type { FlowerComposition, SpeciesComposition } from '../flowerComposition';

/** The species rows a composition layer may drive, by slot name. A composition
 * may name more slots than this (bush, rock, sward); those have no forb row. */
/* `poppy` joined in R4: the species is parked in the shipped table and its
 * geometry, form table and shader pack already exist, so the forb slot list - not
 * a new plant type - is all that stood between the composition and a fourth
 * species. A slot in the registry that is NOT a forb row (sward, bush, rock,
 * trail) stays out of this list. */
export const FORB_SLOTS = ['dandelion', 'daisy', 'yarrow', 'poppy', 'seedPlume'] as const;

/* CP2.7 (docs/realism/R2_grass.md): the plume layer's slot is `seedPlume`, the
 * species row it drives is `grassPlume` - the one slot whose names differ, so
 * the bridge maps instead of indexing. */
const FORB_SLOT_ROWS: readonly (readonly [string, string])[] = [
  ['seedPlume', 'grassPlume']
];

function forbRowName(slot: string): string {
  return FORB_SLOT_ROWS.find(([s]) => s === slot)?.[1] ?? slot;
}

/** One species row with the layer's opinion on top. Every number the drift model
 * reads comes from the layer now; the row keeps only what a layer has no word
 * for, and since R4 not even the parking switch: `l.planted` may plant a species
 * the shipped table parks, which only ever happens behind the lab's gate. */
function withLayer(row: SpeciesComposition, l: HabitatLayer): SpeciesComposition {
  const rock = l.colocate?.find((r) => r.near === 'rock');
  const next: SpeciesComposition = {
    ...row,
    /* R4: the parking switch. A layer that says nothing keeps the row's answer,
     * so every composition written before R4 - and the shipped table, which is
     * what this merges INTO - is byte for byte what it was. */
    planted: l.planted ?? row.planted,
    clumpPlants: l.clumpPlants,
    clumpSigmaM: l.clumpSigmaM,
    driftLongM: l.driftLongM,
    driftBandHM: l.driftBandHM,
    driftCover: l.driftCover,
    driftEdge: l.driftEdge,
    patchM: l.patchM,
    patchCover: l.patchCover,
    stragglerRate: l.stragglerRate,
    moisture: l.bands.moisture ?? row.moisture,
    sun: l.bands.sun ?? row.sun,
    curvature: l.bands.curvature ?? row.curvature,
    slopeDeg: l.bands.slopeDeg ?? row.slopeDeg,
    rockBonus: rock?.gain ?? row.rockBonus
  };
  // exactOptionalPropertyTypes: a layer with no rules must not WRITE the key
  return l.colocate ? { ...next, colocate: l.colocate } : next;
}

export function flowerCompositionWithLayers(
  base: FlowerComposition,
  comp: HabitatComposition | null
): FlowerComposition {
  if (!comp) return base;
  const rows: { [name: string]: SpeciesComposition } = { ...base.species };
  for (const slot of FORB_SLOTS) {
    const layer = comp.layers.find((l) => l.slot === slot);
    const name = forbRowName(slot);
    const row = rows[name];
    if (layer && row) rows[name] = withLayer(row, layer);
  }
  return { ...base, species: rows as FlowerComposition['species'], sunFacingRad: comp.sunFacingRad };
}
