import { describe, expect, it } from 'vitest';
import { checkLicences, isAllowed } from '../src/licences.js';

const allowed = new Set(['MIT', 'Apache-2.0', 'CC0-1.0']);

describe('licence expressions', () => {
  it('allows a listed licence and refuses another', () => {
    expect(isAllowed('MIT', allowed)).toBe(true);
    expect(isAllowed('GPL-2.0-only', allowed)).toBe(false);
  });

  it('needs one side of OR and both sides of AND', () => {
    expect(isAllowed('(MIT OR GPL-2.0-only)', allowed)).toBe(true);
    expect(isAllowed('MIT AND GPL-2.0-only', allowed)).toBe(false);
    expect(isAllowed('Apache-2.0 AND MIT', allowed)).toBe(true);
  });

  it('groups by brackets', () => {
    expect(isAllowed('(GPL-2.0-only OR MIT) AND CC0-1.0', allowed)).toBe(true);
    expect(isAllowed('(GPL-2.0-only OR MIT) AND SSPL-1.0', allowed)).toBe(false);
    expect(isAllowed('GPL-2.0-only OR (MIT AND CC0-1.0)', allowed)).toBe(true);
  });

  it('judges WITH and + by the licence they follow', () => {
    expect(isAllowed('Apache-2.0 WITH LLVM-exception', allowed)).toBe(true);
    expect(isAllowed('MIT+', allowed)).toBe(true);
  });

  it('refuses an unknown or empty licence', () => {
    expect(isAllowed('Unknown', allowed)).toBe(false);
    expect(isAllowed('', allowed)).toBe(false);
  });
});

describe('licence check', () => {
  const list = {
    MIT: [{ name: 'a', versions: ['1.0.0'] }],
    'GPL-2.0-only': [{ name: 'b', versions: ['2.0.0'] }],
    Unknown: [{ name: 'c', versions: ['3.0.0', '3.1.0'] }],
  };

  it('lists the packages that are not allowed', () => {
    const result = checkLicences(list, { allowed: ['MIT'], packages: {} });
    expect(result.refused).toEqual(['b@2.0.0 (GPL-2.0-only)', 'c@3.0.0, 3.1.0 (Unknown)']);
  });

  it('allows a package listed with a reason, and shows the reason in the report', () => {
    const result = checkLicences(list, {
      allowed: ['MIT'],
      packages: { b: 'Dual-licensed as MIT in its README.', c: 'Licence file is MIT.' },
    });
    expect(result.refused).toEqual([]);
    expect(result.report).toContain(
      '| b | 2.0.0 | GPL-2.0-only | Dual-licensed as MIT in its README. |',
    );
    expect(result.report).toContain('3 packages.');
  });
});
