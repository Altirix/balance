import { describe, expect, it } from 'vitest';
import {
  flakyMarkdown,
  knownFlakyOf,
  newlyFlaky,
  newlyFlakyError,
  type FlakyTest,
} from '../src/flaky-reporter';
import { flakyRatchet } from '../src/rules/lists';
import { makeRepo } from './support/rules-repo';

const test = (file: string, name: string): FlakyTest => ({
  project: '@balance/web',
  file,
  name,
  retries: 1,
  error: 'expected 1 to be 2',
});

const knownList = (...tests: string[]) => JSON.stringify({ tests });

describe('the flaky test report', () => {
  it('says nothing when no test needed a retry', () => {
    expect(flakyMarkdown([])).toBeNull();
  });

  it('lists each flaky test with its retries and first error, and escapes pipes', () => {
    const text = flakyMarkdown([test('apps/web/test/a.test.ts', 'a | b')]);
    expect(text).toContain('### Flaky tests: 1');
    expect(text).toContain(
      '| @balance/web | `apps/web/test/a.test.ts` | a \\| b | 1 | expected 1 to be 2 |',
    );
  });
});

describe('the known flaky tests', () => {
  it('reads the test IDs of the list', () => {
    expect(knownFlakyOf(knownList('a.test.ts > x'))).toEqual(['a.test.ts > x']);
  });

  it('refuses a list that is not a list of strings', () => {
    expect(() => knownFlakyOf('{"tests": [1]}')).toThrow('needs a "tests" list of strings');
    expect(() => knownFlakyOf('[]')).toThrow('needs a "tests" list of strings');
  });

  it('fails only for a flaky test that is not on the list, by file and full name', () => {
    const known = test('a.test.ts', 'screen > opens');
    const sameNameOtherFile = test('b.test.ts', 'screen > opens');

    const fresh = newlyFlaky([known, sameNameOtherFile], ['a.test.ts > screen > opens']);

    expect(fresh).toEqual([sameNameOtherFile]);
    expect(newlyFlakyError(fresh)).toContain('- b.test.ts > screen > opens');
  });

  it('does not fail when every flaky test is known', () => {
    const fresh = newlyFlaky([test('a.test.ts', 'x')], ['a.test.ts > x']);

    expect(fresh).toEqual([]);
    expect(newlyFlakyError(fresh)).toBeNull();
  });
});

describe('the known flaky list only shrinks', () => {
  const FILE = 'tools/ci/known-flaky.json';

  function compare(before: string, now: string) {
    const repo = makeRepo();
    try {
      repo.write({ [FILE]: before });
      const sha = repo.commit('base');
      repo.write({ [FILE]: now });
      return flakyRatchet(repo.git, { kind: 'commit', sha, label: 'base' });
    } finally {
      repo.remove();
    }
  }

  it('fails when a test is added, naming it', () => {
    const report = compare(knownList('a > x'), knownList('a > x', 'b > y'));

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toContain('gained 1 test(s):\n    b > y');
  });

  it('fails when one test is swapped for another, though the count stays', () => {
    const report = compare(knownList('a > x'), knownList('b > y'));

    expect(report.errors[0]).toContain('b > y');
  });

  it('passes when a test is removed', () => {
    expect(compare(knownList('a > x', 'b > y'), knownList('b > y')).errors).toEqual([]);
  });

  it('only warns when there is no base commit to compare with', () => {
    const repo = makeRepo();
    try {
      repo.write({ [FILE]: knownList('a > x') });

      const report = flakyRatchet(repo.git, { kind: 'baseline', why: 'no origin/main' });

      expect(report.errors).toEqual([]);
      expect(report.warnings).toEqual([
        'No base commit: the list was not compared. no origin/main',
      ]);
    } finally {
      repo.remove();
    }
  });
});
