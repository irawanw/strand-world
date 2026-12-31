/* forb/headAttribs.glsl - the packed PER-VERTEX attributes every near-head template
 * carries (nearHeadGeometry.ts, nearHeadDandelionGeometry.ts, nearHeadYarrowGeometry.ts
 * and nearHeadPoppyGeometry.ts all bake exactly this set).
 * Purpose: the set is a contract, not a per-species choice - ANGLE gives a program 16
 *   vertex attributes and these draws sit at the ceiling, so a species that wants a new
 *   number packs it into aRK or aMisc instead of adding an eighth attribute (the yarrow
 *   learned this by failing to LINK). Declaring it once is how the four builders and the
 *   four vertex shaders cannot drift apart.
 * Inputs: none (declarations only).
 * Outputs: aStrap (the part's index: the hash key), aCard (the part's own frame; a
 *   ring part carries (cos, sin) of its angle instead), aRK (rim, distance from the head
 *   axis, height in head units, kind), aCentre (the part's midpoint, the jitter pivot),
 *   aNormal, aMisc (part size, part azimuth, part index, shade).
 * Invariants: six attributes, in this order, and `position` on top of them.
 * How to change safely: every builder and every head vertex shader changes with it. */
attribute float aStrap;
attribute vec2 aCard;
attribute vec4 aRK;
attribute vec3 aCentre;
attribute vec3 aNormal;
attribute vec4 aMisc;
