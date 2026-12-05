import { describe, expect, it } from 'vitest';
import { nameSkeleton } from '../../src/index';

describe('nameSkeleton (security review M4-13, T17)', () => {
  it.each([
    ['Аlice', 'Alice', 'Cyrillic capital A'],
    ['аlice', 'alice', 'Cyrillic small a'],
    ['Bеn', 'Ben', 'Cyrillic small e'],
    ['Наnnah', 'Hannah', 'Cyrillic capital H and small a'],
    ['Κate', 'Kate', 'Greek capital K'],
    ['Jοe', 'Joe', 'Greek small o'],
    ['հugo', 'hugo', 'Armenian small h'],
    ['Ａlice', 'Alice', 'full-width A'],
    ['𝐀lice', 'Alice', 'mathematical bold A'],
    ['José', 'Jose', 'combining accent'],
    ['Ian', 'lan', 'capital I and small l'],
    ['B0b', 'Bob', 'zero for o'],
    ['Wi11', 'Will', 'one for l'],
    ['Kim', 'Kirn', 'rn for m'],
    ['Vvalter', 'Walter', 'vv for w'],
    ['  Ana  ', 'ana', 'outer spaces and case'],
  ])('maps %s and %s to one key (%s)', (a, b) => {
    expect(nameSkeleton(a)).toBe(nameSkeleton(b));
  });

  it.each([
    ['Ana', 'Anna'],
    ['Ben', 'Ken'],
    ['Alice', 'Alicia'],
    ['Жenya', 'Zhenya'],
  ])('keeps %s and %s apart', (a, b) => {
    expect(nameSkeleton(a)).not.toBe(nameSkeleton(b));
  });

  it('is linear on a long name', () => {
    const long = 'а'.repeat(100_000);
    expect(nameSkeleton(long)).toBe('a'.repeat(100_000));
  });
});
