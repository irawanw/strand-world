import { expect, it } from 'vitest';
import { MeshStandardNodeMaterial, type NodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';
import { placePlant } from './plantMesh';

it('placePlant puts its step into the shader being built, ahead of the material\'s own', () => {
  const K = T as unknown as { stack(): { nodes: { shaderNode?: { nodeType: string } }[] }; setCurrentStack(s: unknown): void; getCurrentStack(): unknown };
  const seen: boolean[] = [], m = new MeshStandardNodeMaterial() as unknown as { setupPosition(b: unknown): unknown };
  const stack = K.stack(), was = K.getCurrentStack();
  m.setupPosition = () => { seen.push(stack.nodes.some((n) => n.shaderNode?.nodeType === 'void')); return null; };
  placePlant(m as unknown as NodeMaterial);
  K.setCurrentStack(stack);
  try { m.setupPosition({}); } finally { K.setCurrentStack(was); }
  expect(seen).toEqual([true]);
});
