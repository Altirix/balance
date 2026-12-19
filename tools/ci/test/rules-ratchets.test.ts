import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boundaryRatchet, knownViolationsOf } from '../src/rules/boundary-ratchet';
import {
  duplicationRatchet,
  newClones,
  parseJscpdReport,
  type Clone,
} from '../src/rules/duplication-ratchet';
import { oneOffsOf, oneOffsRatchet } from '../src/rules/one-offs-ratchet';
import { readBaseline, resolveBase, type Baseline } from '../src/rules/shared';
import { makeRepo, type TestRepo } from './support/rules-repo';

const NO_BASELINE: Baseline = {
  lint: {},
  duplication: { clones: 0, duplicatedLines: 0 },
  oneOffs: 0,
  boundary: 0,
};

const HIGH_BASELINE: Baseline = {
  lint: {},
  duplication: { clones: 99, duplicatedLines: 999 },
  oneOffs: 99,
  boundary: 99,
};

function parts(oneOffs: { file: string; class: string }[]): string {
  return JSON.stringify({
    parts: [],
    oneOffs: oneOffs.map((o) => ({ ...o, part: 'chip', followUp: 'use the chip' })),
  });
}

function known(entries: [from: string, to: string][]): string {
  return JSON.stringify(
    entries.map(([from, to]) => ({
      type: 'dependency',
      from,
      to,
      rule: { severity: 'error', name: 'screens-no-data-layer' },
    })),
  );
}

/** A function long enough for jscpd (minTokens 20 in the test config) to see a copy. */
const LONG_FUNCTION = (name: string) => `export function ${name}(items: number[]): number {
  let total = 0;
  for (const item of items) {
    if (item > 10) {
      total += item * 2;
    } else if (item < 0) {
      total -= item;
    } else {
      total += item;
    }
  }
  return total + items.length;
}
`;

const JSCPD_CONFIG = JSON.stringify({
  path: ['.'],
  pattern: '{apps,packages,tools}/*/src/**/*.{ts,tsx}',
  ignore: ['**/node_modules/**'],
  minTokens: 20,
  threshold: 1,
  reporters: ['console'],
  absolute: false,
});

describe('resolveBase', () => {
  let repo: TestRepo;
  beforeEach(() => {
    repo = makeRepo();
  });
  afterEach(() => repo.remove());

  it('uses the ref given with --base', () => {
    const first = repo.commit('one');
    repo.commit('two');

    expect(resolveBase(repo.git, 'HEAD^1')).toEqual({
      kind: 'commit',
      sha: first,
      label: 'HEAD^1',
    });
  });

  it('falls back to the baseline file when the ref is not in the checkout', () => {
    repo.commit('only');

    const base = resolveBase(repo.git, 'HEAD^1');

    expect(base.kind).toBe('baseline');
    expect(base).toMatchObject({ why: expect.stringMatching(/HEAD\^1 is not in this checkout/) });
  });
});

describe('readBaseline', () => {
  it('reads a missing file as all zero, so nothing may rise above it', () => {
    const repo = makeRepo();
    try {
      expect(readBaseline(repo.git.root)).toEqual(NO_BASELINE);
    } finally {
      repo.remove();
    }
  });
});

describe('parseJscpdReport and newClones', () => {
  const report = {
    statistics: { total: { clones: 1, duplicatedLines: 12 } },
    duplicates: [
      {
        firstFile: { name: 'apps/a/src/x.ts', start: 1, end: 12 },
        secondFile: { name: 'apps/a/src/y.ts', start: 3, end: 14 },
      },
    ],
  };

  it('reads the totals and each clone with both places', () => {
    expect(parseJscpdReport(report)).toEqual({
      clones: 1,
      duplicatedLines: 12,
      list: [
        {
          first: 'apps/a/src/x.ts',
          second: 'apps/a/src/y.ts',
          where: 'apps/a/src/x.ts:1-12 and apps/a/src/y.ts:3-14',
        },
      ],
    });
  });

  it('refuses a report without statistics', () => {
    expect(() => parseJscpdReport({ duplicates: [] })).toThrow(/statistics/);
  });

  it('names only the clones of a file pair that has more clones than before', () => {
    const clone = (first: string, second: string): Clone => ({ first, second, where: first });
    const before = [clone('a', 'b')];
    const after = [clone('b', 'a'), clone('a', 'b'), clone('c', 'd')];

    expect(newClones(before, after).map((c) => [c.first, c.second])).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
});

describe('duplicationRatchet', () => {
  let repo: TestRepo;
  let base: string;
  beforeEach(() => {
    repo = makeRepo();
    repo.write({
      '.jscpd.json': JSCPD_CONFIG,
      'apps/a/src/one.ts': LONG_FUNCTION('one'),
    });
    base = repo.commit('base');
  });
  afterEach(() => repo.remove());

  it('fails when a change copies code, naming both places', () => {
    repo.write({ 'apps/a/src/two.ts': LONG_FUNCTION('two') });

    const report = duplicationRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/^Duplication rose: 0 -> 1 clones/);
    expect(report.errors[0]).toMatch(/apps\/a\/src\/one\.ts:\d+-\d+ and apps\/a\/src\/two\.ts/);
  });

  it('passes when a clone of the base stays and nothing new is copied', () => {
    repo.write({ 'apps/a/src/two.ts': LONG_FUNCTION('two') });
    const withClone = repo.commit('a clone on the base');
    repo.write({ 'apps/a/src/three.ts': 'export const three = 3;\n' });

    const report = duplicationRatchet(repo.git, resolveBase(repo.git, withClone), HIGH_BASELINE);

    expect(report.errors).toEqual([]);
    expect(report.lines[1]).toMatch(/^On [0-9a-f]+ \([0-9a-f]{9}\): 1 clones/);
  });
});

describe('oneOffsRatchet', () => {
  let repo: TestRepo;
  let base: string;
  beforeEach(() => {
    repo = makeRepo();
    repo.write({ 'docs/design/parts.json': parts([{ file: 'a.css', class: 'a-pill' }]) });
    base = repo.commit('base');
  });
  afterEach(() => repo.remove());

  it('fails when a one-off is added, naming it', () => {
    repo.write({
      'docs/design/parts.json': parts([
        { file: 'a.css', class: 'a-pill' },
        { file: 'b.css', class: 'b-chip' },
      ]),
    });

    const report = oneOffsRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.errors).toEqual([
      expect.stringMatching(/^One-offs rose from 1 to 2\.\n {4}b\.css \.b-chip\n/),
    ]);
  });

  it('passes when a one-off moves onto its part', () => {
    repo.write({ 'docs/design/parts.json': parts([]) });

    const report = oneOffsRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.errors).toEqual([]);
    expect(report.lines).toContain('One-offs in docs/design/parts.json now: 0.');
  });

  it('refuses a parts file with no oneOffs list', () => {
    expect(() => oneOffsOf('{"parts": []}')).toThrow(/no oneOffs list/);
  });
});

describe('boundaryRatchet', () => {
  const FILE = 'tools/ci/depcruise-known-violations.json';
  let repo: TestRepo;
  let base: string;
  beforeEach(() => {
    repo = makeRepo();
    repo.write({ [FILE]: known([['screens/A.tsx', 'group/local.ts']]) });
    base = repo.commit('base');
  });
  afterEach(() => repo.remove());

  it('fails when the list gains an entry, even when another is fixed', () => {
    repo.write({ [FILE]: known([['screens/B.tsx', 'api/client.ts']]) });

    const report = boundaryRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.errors).toEqual([
      expect.stringMatching(
        /gained 1:\n {4}screens\/B\.tsx -> api\/client\.ts \(screens-no-data-layer\)\n/,
      ),
    ]);
  });

  it('passes when the list shrinks', () => {
    repo.write({ [FILE]: known([]) });

    const report = boundaryRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.errors).toEqual([]);
  });

  it('warns that the baseline file is stale when it is higher than the list', () => {
    const report = boundaryRatchet(repo.git, resolveBase(repo.git, base), HIGH_BASELINE);

    expect(report.warnings).toEqual([
      expect.stringMatching(/stale: known boundary violations is 1, the file says 99\. Lower it/),
    ]);
  });

  it('fails over the baseline when there is no base commit', () => {
    const noBase = resolveBase(repo.git, undefined);

    const report = boundaryRatchet(repo.git, noBase, NO_BASELINE);

    expect(report.errors).toEqual([
      expect.stringMatching(/^known boundary violations: 1, over the 0/),
    ]);
  });

  it('reads each entry as from, to and rule', () => {
    expect(knownViolationsOf(known([['a', 'b']]))).toEqual(['a -> b (screens-no-data-layer)']);
  });
});
