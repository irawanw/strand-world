/* demWrite.mjs — encode a height grid as the SDEM binary (version 2).
 * Purpose: the writer half of tools/lib/demBake.mjs; the header layout lives here
 * with the code that fills it.
 * Inputs: an n x n height grid in metres, span, window lon/lat, source id, flags
 * and the before/after seam scores.
 * Outputs: a Buffer: 64 B little-endian header + Int16[n*n] decimetres, row-major
 * from the north-west texel.
 * Invariants: version 2 stores decimetres (MM_PER_UNIT = 100) so the terrarium
 * source's 1/256 m does not become a 1 m staircase; values are clamped to Int16.
 * How to change safely: a new field needs a version bump and a matching reader.
 */

/* -------------------------------------------------------------------- write */
export const MM_PER_UNIT = 100; // version 2 unit: decimetres, range +-3276.7 m
/** Header (64 B, little-endian): magic SDEM | u16 version | u16 headerLen |
 * u32 n | u32 spanM | u32 sourceId | u32 flags | i32 seaLevelM | f64 lon |
 * f64 lat | f32 cellM | f32 seamScoreBefore | f32 seamScoreAfter | u32 mmPerUnit |
 * 4 B spare. Payload: Int16[n*n] heights in 1/mmPerUnit metres (version 2: 100 mm
 * = decimetres), row-major from the north-west texel. Version 1 stored whole
 * metres; the terrarium source is 1/256 m, so that round threw away the sub-metre
 * slope and left a 1 m staircase on every gentle flank. */
export function writeDem(g, n, spanM, win, sourceId, flags, before, after) {
  const head = new ArrayBuffer(64);
  const dv = new DataView(head);
  for (let i = 0; i < 4; i++) dv.setUint8(i, 'SDEM'.charCodeAt(i));
  dv.setUint16(4, 2, true);
  dv.setUint16(6, 64, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, Math.round(spanM), true);
  dv.setUint32(16, sourceId, true);
  dv.setUint32(20, flags, true);
  dv.setInt32(24, 0, true);
  dv.setFloat64(28, win.lon, true);
  dv.setFloat64(36, win.lat, true);
  dv.setFloat32(44, spanM / n, true);
  dv.setFloat32(48, before, true);
  dv.setFloat32(52, after, true);
  dv.setUint32(56, MM_PER_UNIT, true);
  const body = new Int16Array(n * n);
  const scale = 1000 / MM_PER_UNIT; // stored units per metre
  for (let i = 0; i < n * n; i++)
    body[i] = Math.max(-32768, Math.min(32767, Math.round(g[i] * scale)));
  return Buffer.concat([
    Buffer.from(head),
    Buffer.from(body.buffer, body.byteOffset, body.byteLength),
  ]);
}

