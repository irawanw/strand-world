import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { installUniformUploads, trackInstanceMatrix } from './uniformUploads';

interface Call { start: number; count: number }
/** A backend that logs what would be written, and clears the list like three's Bindings does. */
function rig(): { update(x: { updateRanges: Call[] }): Call[]; log: Call[] } {
  const log: Call[] = [], gpu = {};
  const backend = {
    get: () => ({ buffer: gpu }),
    updateBinding(x: { updateRanges: Call[] }): void {
      const whole = [{ start: 0, count: -1 }];
      log.push(...(x.updateRanges.length ? x.updateRanges.map((r) => ({ ...r })) : whole));
    }
  };
  installUniformUploads(backend);
  return { log, update(x) { const n = log.length; backend.updateBinding(x); x.updateRanges.length = 0; return log.slice(n); } };
}

describe('uniformUploads', () => {
  it('sends one range covering every changed uniform', () => {
    const x = { buffer: new Float32Array(64), updateRanges: [{ start: 4, count: 3 }, { start: 20, count: 1 }] };
    expect(rig().update(x)).toEqual([{ start: 4, count: 17 }]);
  });

  it('sends an instance matrix buffer only when its live part changed', () => {
    const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.Material(), 8);
    trackInstanceMatrix(mesh);
    const x = { isNodeUniformBuffer: true, buffer: mesh.instanceMatrix.array, updateRanges: [] as Call[] };
    const r = rig(), m = new THREE.Matrix4();
    const put = (i: number, v: number): void => { mesh.setMatrixAt(i, m.makeTranslation(v, 0, 0)); mesh.instanceMatrix.needsUpdate = true; };
    mesh.count = 2; put(0, 1); put(1, 2);
    expect(r.update(x)).toEqual([{ start: 0, count: 32 }]);
    expect(r.update(x)).toEqual([]); // same version
    put(0, 1); put(1, 2);
    expect(r.update(x)).toEqual([]); // rewritten with the same values
    put(1, 3);
    expect(r.update(x)).toEqual([{ start: 0, count: 32 }]);
    mesh.count = 3; // a grown count must send the new instance even without a version bump
    expect(r.update(x)).toEqual([{ start: 0, count: 48 }]);
    mesh.count = 0;
    expect(r.update(x)).toEqual([]);
  });
});
