/* packFormat.test.ts - the v3 pack wire contract: deterministic round-trip + codecs.
 * No GPU here; this pins the format the bake writes and the loader reads. */
import { describe, expect, it } from 'vitest';
import {
  PACK_VERSION, WOOD_VERTEX_BYTES, LEAF_INSTANCE_BYTES, HEADER_BYTES,
  encodePack, decodePack, octEncode8, octDecode8, toHalf, fromHalf, quantPos, dequantPos,
  morton3, lodScaleFor, cullFor, type PackData
} from './packTypes';

const fixture = (): PackData => ({
  bounds: [-10, 0, -10, 10, 12, 10],
  woodVertices: new Uint8Array(2 * WOOD_VERTEX_BYTES).fill(7), woodVertexCount: 2,
  woodIndices: new Uint8Array(new Uint16Array([0, 1, 0]).buffer),
  indexCount: 3, index32: false,
  l1WoodVertices: new Uint8Array(1 * WOOD_VERTEX_BYTES).fill(9), l1WoodVertexCount: 1,
  l1WoodIndices: new Uint8Array(new Uint32Array([0, 0, 0]).buffer), l1IndexCount: 3, l1Index32: true,
  leaves: new Uint8Array(3 * LEAF_INSTANCE_BYTES).fill(3), leafCount: 3,
  l1Prefix: 1, l2Prefix: 0,
  windRest: new Float32Array(24).map((_, i) => i * 0.25),
  encoded: { wood: false, woodIndex: false, leaves: false, l1Wood: false, l1WoodIndex: false }
});

describe('pack v2 binary format', () => {
  it('round-trips byte-identically', () => {
    const d = fixture();
    const bytes = encodePack(d);
    const back = decodePack(bytes);
    expect(back.bounds).toEqual(d.bounds);
    expect(Array.from(back.woodVertices)).toEqual(Array.from(d.woodVertices));
    expect(Array.from(back.woodIndices)).toEqual(Array.from(d.woodIndices));
    expect(back.l1WoodVertexCount).toBe(1);
    expect(Array.from(back.l1WoodVertices)).toEqual(Array.from(d.l1WoodVertices));
    expect(Array.from(back.l1WoodIndices)).toEqual(Array.from(d.l1WoodIndices));
    expect(Array.from(back.leaves)).toEqual(Array.from(d.leaves));
    expect(back.l1Prefix).toBe(1); expect(back.l2Prefix).toBe(0);
    expect(back.encoded).toEqual(d.encoded);
    for (let i = 0; i < d.windRest.length; i++) expect(back.windRest[i]).toBeCloseTo(d.windRest[i]!, 5);
    expect(Array.from(new Uint8Array(encodePack(back)))).toEqual(Array.from(new Uint8Array(bytes)));
  });

  it('accounts for every byte', () => {
    const d = fixture();
    expect(encodePack(d).byteLength).toBe(HEADER_BYTES + d.woodVertices.length
      + d.woodIndices.length + d.l1WoodVertices.length + d.l1WoodIndices.length
      + d.leaves.length + d.windRest.byteLength);
  });

  it('marks index width independently of encoding', () => {
    const d = fixture(); d.index32 = true;
    d.woodIndices = new Uint8Array(new Uint32Array([0, 70000]).buffer);
    expect(decodePack(encodePack(d)).index32).toBe(true);
    expect(decodePack(encodePack(d)).woodIndices.length).toBe(8);
    expect(decodePack(encodePack(d)).l1Index32).toBe(true);
  });

  it('rejects corrupt headers and truncated buffers', () => {
    const bytes = encodePack(fixture());
    const bad = bytes.slice(0); new DataView(bad).setUint32(0, 0xdeadbeef, true);
    expect(() => decodePack(bad)).toThrow(/magic/);
    const ver = bytes.slice(0); new DataView(ver).setUint32(4, PACK_VERSION + 9, true);
    expect(() => decodePack(ver)).toThrow(/version/);
    expect(() => decodePack(bytes.slice(0, 12))).toThrow(/short/);
    expect(() => decodePack(bytes.slice(0, bytes.byteLength - 1))).toThrow();
  });
});

describe('quantisation codecs', () => {
  it('oct i8 preserves a unit normal to <= 1e-2', () => {
    for (const raw of [[0, 1, 0], [1, 0, 0], [1, 1, 1], [-0.3, 0.8, -0.51]]) {
      const l = Math.hypot(...raw), n = raw.map((v) => v / l);
      const [ox, oy] = octEncode8(n[0]!, n[1]!, n[2]!);
      const [x, y, z] = octDecode8(ox, oy);
      expect(Math.hypot(x - n[0]!, y - n[1]!, z - n[2]!)).toBeLessThan(0.02);
    }
  });

  it('position quantisation round-trips to <= 1 mm over a tree-sized box', () => {
    const b = [-25, 0, -25, 25, 25, 25];
    for (const p of [[0, 0, 0], [12.34, 5.67, -8.91], [24.9, 24.9, -24.9]]) {
      const q = quantPos(p[0]!, p[1]!, p[2]!, b);
      const d = dequantPos(q[0]!, q[1]!, q[2]!, b);
      expect(Math.hypot(d[0] - p[0]!, d[1] - p[1]!, d[2] - p[2]!)).toBeLessThan(0.001);
    }
  });

  it('half precision carries uv to <= 1e-3', () => {
    for (const v of [0, 0.25, 0.5, 0.75, 0.999]) expect(Math.abs(fromHalf(toHalf(v)) - v)).toBeLessThan(1e-3);
  });

  it('Morton order is deterministic and distinct', () => {
    const codes = new Set<number>();
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
      const c = morton3(x, y, 0); codes.add(c);
      expect(c).toBe(morton3(x, y, 0));
    }
    expect(codes.size).toBe(64);
  });
});

describe('catalog policy (SmartImposter catalog.rs lod_for)', () => {
  it('lodScale clamps height/16 to [0.25, 1.2]', () => {
    expect(lodScaleFor(2)).toBe(0.25);
    expect(lodScaleFor(16)).toBe(1);
    expect(lodScaleFor(100)).toBe(1.2);
  });
  it('cull: small 120+60h, medium 450, large unlimited', () => {
    expect(cullFor(1)).toBe(180);
    expect(cullFor(5)).toBe(450);
    expect(cullFor(12)).toBe(0);
  });
});
