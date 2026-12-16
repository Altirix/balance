import { CATEGORY_PALETTE } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { customColor } from '../../src/index';

/* Tone of a custom category (category icon spec, gap 53): FNV-1a 32 bit of the id, mod 16. */
describe('customColor', () => {
  it('follows the FNV-1a reference values', () => {
    // FNV-1a("") = 0x811c9dc5 (mod 16 = 5), FNV-1a("abc") = 0x1a47e90b (mod 16 = 11).
    expect(customColor('')).toBe('teal');
    expect(customColor('abc')).toBe('purple');
  });

  it('is stable and always a palette token', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `cat-${String(i)}`);
    for (const id of ids) {
      expect(customColor(id)).toBe(customColor(id));
      expect(Object.keys(CATEGORY_PALETTE)).toContain(customColor(id));
    }
    expect(new Set(ids.map(customColor)).size).toBe(16);
  });
});
