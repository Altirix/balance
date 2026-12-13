import { describe, expect, it } from 'vitest';
import {
  diffCoverage,
  diffCoverageReport,
  parseDiff,
  parseLcov,
  ranges,
} from '../src/diff-coverage';

const LCOV = [
  'TN:',
  'SF:/repo/packages/core/src/a.ts',
  'DA:1,3',
  'DA:2,0',
  'DA:3,0',
  'DA:5,1',
  'end_of_record',
  'SF:/repo/apps/web/src/b.ts',
  'DA:10,0',
  'end_of_record',
].join('\n');

const DIFF = [
  'diff --git a/packages/core/src/a.ts b/packages/core/src/a.ts',
  '--- a/packages/core/src/a.ts',
  '+++ b/packages/core/src/a.ts',
  '@@ -1,0 +2,3 @@',
  '+x',
  '@@ -9 +7 @@',
  '-old',
  '+comment',
  'diff --git a/README.md b/README.md',
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  'diff --git a/apps/web/src/gone.ts b/apps/web/src/gone.ts',
  '--- a/apps/web/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
].join('\n');

const CONFIG = { minPercent: 80, maxListedRanges: 30 };

describe('changed-line coverage', () => {
  it('reads lcov line hits by repository path', () => {
    const hits = parseLcov(LCOV, '/repo');
    expect([...hits.keys()]).toEqual(['packages/core/src/a.ts', 'apps/web/src/b.ts']);
    expect(hits.get('packages/core/src/a.ts')?.get(2)).toBe(0);
  });

  it('reads the added lines of each file and skips deleted files', () => {
    const changed = parseDiff(DIFF);
    expect([...(changed.get('packages/core/src/a.ts') ?? [])]).toEqual([2, 3, 4, 7]);
    expect(changed.has('README.md')).toBe(true);
    expect(changed.has('apps/web/src/gone.ts')).toBe(false);
  });

  it('joins line numbers into ranges', () => {
    expect(ranges([1, 2, 3, 7, 9, 10])).toEqual(['1-3', '7', '9-10']);
    expect(ranges([])).toEqual([]);
  });

  it('counts only changed lines the tests instrument', () => {
    const results = diffCoverage(parseLcov(LCOV, '/repo'), parseDiff(DIFF));
    expect(results).toEqual([
      { file: 'packages/core/src/a.ts', covered: 0, total: 2, missed: ['2-3'] },
    ]);
  });

  it('fails under the floor and lists the uncovered lines', () => {
    const { markdown, ok } = diffCoverageReport(
      [{ file: 'packages/core/src/a.ts', covered: 3, total: 4, missed: ['9'] }],
      CONFIG,
    );
    expect(ok).toBe(false);
    expect(markdown).toContain('3 of 4 changed code lines covered: **75.0%** (floor 80%).');
    expect(markdown).toContain('| packages/core/src/a.ts | 3/4 | 9 |');
  });

  it('passes at the floor, and with no changed code', () => {
    const at = diffCoverageReport([{ file: 'a.ts', covered: 4, total: 5, missed: ['1'] }], CONFIG);
    expect(at.ok).toBe(true);
    expect(diffCoverageReport([], CONFIG)).toEqual({
      markdown: '### Changed-line coverage\n\nNo changed code lines.\n',
      ok: true,
    });
  });

  it('lists at most the configured number of ranges', () => {
    const { markdown } = diffCoverageReport(
      [{ file: 'a.ts', covered: 0, total: 4, missed: ['1', '3', '5', '7'] }],
      { minPercent: 80, maxListedRanges: 2 },
    );
    expect(markdown).toContain('| a.ts | 0/4 | 1, 3 and 2 more |');
  });
});
