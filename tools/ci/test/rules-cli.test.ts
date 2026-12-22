import { describe, expect, it } from 'vitest';
import { formatReport, loweredBaseline, parseArgs } from '../src/rules/cli';
import type { Baseline, Report } from '../src/rules/shared';

const baseline = (lint: Record<string, number>, n: number): Baseline => ({
  lint,
  duplication: { clones: n, duplicatedLines: n * 10 },
  oneOffs: n,
  boundary: n,
});

describe('parseArgs', () => {
  it('runs every check when none is named', () => {
    expect(parseArgs([])).toEqual({
      checks: ['lint', 'duplication', 'copies', 'typed', 'one-offs', 'boundary', 'areas', 'flaky'],
      base: undefined,
      writeBaseline: false,
    });
  });

  it('reads the checks named and the base ref', () => {
    expect(parseArgs(['lint', '--base', 'HEAD^1', 'areas'])).toEqual({
      checks: ['lint', 'areas'],
      base: 'HEAD^1',
      writeBaseline: false,
    });
  });

  it('refuses --base without a ref', () => {
    expect(() => parseArgs(['--base'])).toThrow(/--base needs a ref/);
  });

  it('refuses an unknown check, listing the known ones', () => {
    expect(() => parseArgs(['knip'])).toThrow(/Unknown argument knip\. Checks: lint, duplication/);
  });
});

describe('formatReport', () => {
  const report: Report = {
    name: 'Lint ratchet (rule 1)',
    lines: ['Now: 3.'],
    errors: ['r1 rose from 2 to 3.'],
    warnings: ['the baseline is stale.\nmore'],
  };

  it('marks a report with an error as failed and prints each finding', () => {
    expect(formatReport(report, false)).toBe(
      [
        'FAIL  Lint ratchet (rule 1)',
        '  Now: 3.',
        '  warning: the baseline is stale.\nmore',
        '  error: r1 rose from 2 to 3.',
      ].join('\n'),
    );
  });

  it('adds a GitHub warning annotation with the first line of each warning', () => {
    expect(formatReport(report, true)).toContain(
      '::warning title=Lint ratchet (rule 1)::the baseline is stale.\n',
    );
  });
});

describe('loweredBaseline', () => {
  it('lowers each count to today and never raises one', () => {
    const old = baseline({ r1: 5, r2: 1, gone: 2 }, 4);
    const now = baseline({ r1: 3, r2: 4, fresh: 1 }, 6);

    expect(loweredBaseline(old, now, false)).toEqual(baseline({ r1: 3, r2: 1 }, 4));
  });

  it('takes today as it is when there is no baseline file yet', () => {
    const now = baseline({ r1: 3 }, 6);

    expect(loweredBaseline(baseline({}, 0), now, true)).toEqual(now);
  });
});
