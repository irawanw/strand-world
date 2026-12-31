/* labGroundSoften.ts - the lab's opinion about the GROUND between blades.
 * Purpose: the habitat-lab meadow read as camo - a bare gap was a DIFFERENT
 * colour (soil) rather than a darker shade of the same green. This writes the
 * one vec3 the ground shader reads for that. The live field never arms it, so
 * the shipped uniform keeps its (off) default and the live frame is
 * byte-identical (verified: golden terrain 0.000).
 * Inputs: the armed composition's `groundSoften` (world/habitat/composition.ts).
 * Outputs: U.uLabGround = (bladeShade, softenK) - the final-albedo softening.
 * Invariants: both are 0 when the lab is closed or the composition says nothing,
 * and the shader's mix(col, lush * shade, k * cover * (1 - trail)) is an identity
 * at k = 0, so "absent" is provably the shipped look (live golden 0.000).
 * How to change safely: the numbers live in the composition and docs/TUNING.md;
 * this file only moves them into the uniform. */
import * as THREE from 'three';
import { habitatLabComposition } from '../../config/habitatLab';

/* Built with the ground uniform group, which is the moment the lab's choice is
 * already known and the bag does not exist yet - writing U.uLabGround from an
 * arm would be undefined there (measured: the page died at boot). */
export function labGroundSoftenValue(): THREE.Vector2 {
  const soft = habitatLabComposition()?.groundSoften;
  return soft
    ? new THREE.Vector2(soft.bladeShade, soft.softenK)
    : new THREE.Vector2(0, 0);
}
