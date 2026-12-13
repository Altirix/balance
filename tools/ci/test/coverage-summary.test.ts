import { describe, expect, it } from 'vitest';
import { coverageMarkdown, packageOf } from '../src/coverage-summary';

const counts = (total: number, covered: number) => ({ total, covered });
const file = (lines: number, covered: number) => ({
  lines: counts(lines, covered),
  statements: counts(lines, covered),
  functions: counts(2, 1),
  branches: counts(0, 0),
});

describe('the coverage summary', () => {
  it('names a package by its first two folders', () => {
    expect(packageOf('/repo/apps/web/src/a.ts', '/repo')).toBe('apps/web');
  });

  it('adds files up by package and ends with the total', () => {
    const text = coverageMarkdown(
      {
        total: file(30, 20),
        '/repo/apps/web/src/a.ts': file(10, 5),
        '/repo/apps/web/src/b.ts': file(10, 10),
        '/repo/packages/core/src/c.ts': file(10, 5),
      },
      '/repo',
    );
    expect(
      text.split('\n').filter((l) => l.startsWith('| apps') || l.startsWith('| packages')),
    ).toEqual([
      '| apps/web | 75.0% | 100.0% | 50.0% | 5 |',
      '| packages/core | 50.0% | 100.0% | 50.0% | 5 |',
    ]);
    expect(text).toContain('| **Total** | 66.7% | 100.0% | 50.0% | 10 |');
  });
});
