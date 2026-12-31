/* events.test.ts - typed bus behavior: delivery, unsubscribe. */
import { describe, expect, it } from 'vitest';
import { Bus } from './events';

describe('Bus', () => {
  it('delivers payloads to every handler', () => {
    const bus = new Bus();
    const seen: number[] = [];
    bus.on('frame', ({ dt }) => seen.push(dt));
    bus.on('frame', ({ time }) => seen.push(time));
    bus.emit('frame', { dt: 1, time: 2 });
    expect(seen).toEqual([1, 2]);
  });

  it('stops delivering after unsubscribe, idempotently', () => {
    const bus = new Bus();
    let n = 0;
    const off = bus.on('frame', () => n++);
    bus.emit('frame', { dt: 0, time: 0 });
    off();
    off();
    bus.emit('frame', { dt: 0, time: 0 });
    expect(n).toBe(1);
  });

  it('emitting with no handlers is a no-op', () => {
    const bus = new Bus();
    expect(() => bus.emit('frame', { dt: 0, time: 0 })).not.toThrow();
  });
});
