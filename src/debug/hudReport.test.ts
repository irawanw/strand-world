import { describe, expect, it } from 'vitest';
import { keptParams } from './hudReport';

describe('keptParams (the copied HUD URL keeps the page query)', () => {
  it('keeps every parameter except debug, seed and cam', () => {
    expect(keptParams('?debug=1&seed=7&real=1&cam=1,2,3,0,0,8&rk=SHADOW,POST&crouch=1')).toBe(
      '&real=1&rk=SHADOW,POST&crouch=1'
    );
  });
  it('is empty for a bare page', () => {
    expect(keptParams('')).toBe('');
    expect(keptParams('?debug=1&seed=7')).toBe('');
  });
  it('keeps a flag without a value and encodes odd characters', () => {
    expect(keptParams('?real&q=a b')).toBe('&real&q=a%20b');
  });
});
