import { describe, expect, it } from 'vitest';
import { lookAlikeMember } from '../src/features/roster';

describe('look-alike member name', () => {
  const others = ['Alice', 'Ben', 'José'];

  it('finds a name with a Cyrillic letter, or a digit or rn trick', () => {
    expect(lookAlikeMember('Аlice', others)).toBe('Alice');
    expect(lookAlikeMember('A1ice', others)).toBe('Alice');
    expect(lookAlikeMember('Jose', others)).toBe('José');
  });

  it('leaves an exact duplicate to the duplicate error, and a different name alone', () => {
    expect(lookAlikeMember('alice', others)).toBeNull();
    expect(lookAlikeMember('Carol', others)).toBeNull();
    expect(lookAlikeMember('  ', others)).toBeNull();
  });
});
