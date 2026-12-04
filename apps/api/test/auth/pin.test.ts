import { describe, expect, it } from 'vitest';
import { hashPin, verifyPin } from '../../src/auth/pin';

describe('PIN hash', () => {
  it('verifies the right PIN only, with a new salt each time', async () => {
    const a = await hashPin('482916');
    const b = await hashPin('482916');
    expect(a).not.toBe(b);
    expect(a).not.toContain('482916');
    expect(await verifyPin('482916', a)).toBe(true);
    expect(await verifyPin('482916', b)).toBe(true);
    expect(await verifyPin('482917', a)).toBe(false);
    expect(await verifyPin('', a)).toBe(false);
  });

  it('never matches a stored value that is not a known hash form', async () => {
    const good = await hashPin('482916');
    const parts = good.split('$');
    const bad = [
      '',
      '482916',
      'argon2id$x',
      parts.slice(0, 5).join('$'),
      ['scrypt', '30', ...parts.slice(2)].join('$'),
      ['scrypt', '15', '99', ...parts.slice(3)].join('$'),
      [...parts.slice(0, 5), 'AAAA'].join('$'),
    ];
    for (const stored of bad) expect(await verifyPin('482916', stored)).toBe(false);
  });
});
