import { expect, it, vi } from 'vitest';
vi.mock('../../../assets/rocks/stone.webp?url', () => ({ default: '' }));
vi.mock('../../../assets/rocks/moss.webp?url', () => ({ default: '' }));
import { splatCanopy } from './rockSkin';

it('tree cover: full inside a wood, none in the open, partial under one tree', () => {
  const side = 32, sizeM = 256, out = new Uint8Array(side * side), rec: number[] = [];
  for (let z = 4; z < 100; z += 7) for (let x = 4; x < 100; x += 7) rec.push(x, 0, z, 0, 1, 0);
  rec.push(204, 0, 204, 0, 1, 0);
  const sum = new Float32Array(side * side), trees = new Float32Array(rec);
  splatCanopy(sum, out, side, sizeM, trees, 1, 4.2);
  const at = (x: number, z: number): number => out[((Math.floor(z / 8) + side / 2) % side) * side + ((Math.floor(x / 8) + side / 2) % side)]!;
  expect(at(50, 50)).toBe(255);
  expect(at(150, 150)).toBe(0);
  expect(at(204, 204)).toBeGreaterThan(40);
  expect(at(204, 204)).toBeLessThan(200);
  splatCanopy(sum, out, side, sizeM, trees, -1, 4.2);
  expect(Math.max(...out)).toBe(0);
});
