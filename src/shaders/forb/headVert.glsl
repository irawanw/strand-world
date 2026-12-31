/* forb/headVert.glsl - the shared VERTEX preamble every near-head shader needs: the
 * plant hash, the wind, the stem and head frame, the placement tail, and the turn the
 * head's own azimuth ring uses.
 * Purpose: these five lines are not a per-species choice - every near head is placed on
 *   a live forb instance through makeStem()/headFrame()/headPlace(), so the alternative
 *   was four copies of the same preamble drifting apart (the yarrow's aPart and the
 *   dandelion's aPart are already different numbers).
 * Inputs: none (declarations and one pure helper).
 * Outputs: aPart (the stem slot this mesh occupies: 2 = the head), the four chunks, and
 *   turnZ() - turn a head-frame point or direction about the head's axis.
 * Invariants: aPart is declared BEFORE headFrame.glsl reads it.
 * How to change safely: every near-head vertex shader changes with it. */
const float aPart = 2.0;
#include "lib/hash.glsl"
#include "lib/wind.glsl"
#include "forb/headFrame.glsl"
#include "forb/headPlace.glsl"

/** turn a head-frame point or direction about the head's axis */
vec3 turnZ(vec3 v, float ca, float sa) {
  return vec3(v.x * ca - v.y * sa, v.x * sa + v.y * ca, v.z);
}
