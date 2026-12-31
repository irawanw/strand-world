/* scRing.ts - one ring of the SC tube mesh (OAK2-SC2h).

   A ring is `seg` vertices around the chain's frame (normal / binormal / tangent), written into the
   shared position / normal / uv / node-index buffers. It is split out of scTubes.ts because a ring is
   also what a JOIN is made of - the halfway ring and a chain's start ring are rings with a different
   uv - and because the tube builder was past its line budget.

   `uvOn(a, cum, out)` decides the bark uv at angle `a` after `cum` metres of the ring's OWN polygon
   arc: u comes from the arc, never from `a * r`, so a NON-circular ring (the root flare's lobes) still
   puts one tile of bark on one tile of surface. `radAt` is what makes a ring non-circular; leave it
   undefined for a plain circle.
*/

export interface Ring {
  base: number;
  seg: number;
}

/** Write one ring: `uvOn` gives the uv at angle `a` (metres, or a rectangle of the bark atlas), so a
 * node ring and a chain's START ring share the geometry but not the uv. */
export function ringVerts(pos: Float32Array, nor: Float32Array, uv: Float32Array, vnode: Int32Array, ring: Ring, cx: number, cy: number, cz: number, r: number, node: number, nrm: Float32Array, bin: Float32Array, tan: Float32Array, uvOn: (a: number, cum: number, out: Float32Array) => void, uvAxis: Float32Array, radAt?: (a: number) => number): void {
  const nx = nrm[node * 3]!,
    ny = nrm[node * 3 + 1]!,
    nz = nrm[node * 3 + 2]!;
  const bx = bin[node * 3]!,
    by = bin[node * 3 + 1]!,
    bz = bin[node * 3 + 2]!;
  const two = new Float32Array(2);
  /* SC2h item 6 (the bisect's cause): `radAt` lets a ring be NON-circular - the root flare widens the
   * trunk by lobes, so the surface distance between two vertices is not r * da. `cum` is the ring's own
   * polygon arc, walked as the vertices are written, and it is what u is made from: one tile of bark
   * then covers one tile of ACTUAL surface at every height and every azimuth, which is the whole
   * difference between a flare that reads as bark and a flare that reads as a hard line. */
  let cum = 0,
    qx = 0,
    qy = 0,
    qz = 0;
  for (let k = 0; k <= ring.seg; k++) {
    const a = (2 * Math.PI * k) / ring.seg,
      ca = Math.cos(a),
      sa = Math.sin(a);
    const dx = nx * ca + bx * sa,
      dy = ny * ca + by * sa,
      dz = nz * ca + bz * sa;
    const w = (ring.base + k) * 3,
      t = (ring.base + k) * 2;
    const rk = radAt ? radAt(a) : r;
    const vx = cx + dx * rk,
      vy = cy + dy * rk,
      vz = cz + dz * rk;
    if (k > 0) cum += Math.hypot(vx - qx, vy - qy, vz - qz);
    qx = vx;
    qy = vy;
    qz = vz;
    pos[w] = vx;
    pos[w + 1] = vy;
    pos[w + 2] = vz;
    nor[w] = dx;
    nor[w + 1] = dy;
    nor[w + 2] = dz;
    uvOn(a, cum, two);
    uv[t] = two[0]!;
    uv[t + 1] = two[1]!;
    vnode[ring.base + k] = node;
  }
  const ax = ring.base + ring.seg + 1,
    wa = ax * 3,
    ta = ax * 2; // this ring's axis vertex
  pos[wa] = cx;
  pos[wa + 1] = cy;
  pos[wa + 2] = cz;
  nor[wa] = tan[node * 3]!;
  nor[wa + 1] = tan[node * 3 + 1]!;
  nor[wa + 2] = tan[node * 3 + 2]!;
  uv[ta] = uvAxis[0]!;
  uv[ta + 1] = uvAxis[1]!;
  vnode[ax] = node;
}
