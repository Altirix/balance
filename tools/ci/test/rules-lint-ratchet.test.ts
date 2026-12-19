import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ALL_RULES,
  compareCounts,
  countInline,
  countSuppressions,
  inlineDisables,
  lintRatchet,
  rulesOfComment,
  type Counts,
} from '../src/rules/lint-ratchet';
import { resolveBase, type Baseline } from '../src/rules/shared';
import { makeRepo, suppressions, type TestRepo } from './support/rules-repo';

// The directive is split so this file's own strings never read as one.
const DISABLE = 'eslint-' + 'disable';

const NO_BASELINE: Baseline = {
  lint: {},
  duplication: { clones: 0, duplicatedLines: 0 },
  oneOffs: 0,
  boundary: 0,
};

function counts(entries: Record<string, Record<string, number>>): Counts {
  return new Map(
    Object.entries(entries).map(([rule, files]) => [rule, new Map(Object.entries(files))]),
  );
}

describe('rulesOfComment', () => {
  it('reads the rules a next-line directive names, without its reason', () => {
    expect(rulesOfComment(` ${DISABLE}-next-line rule-a, plugin/rule-b -- why it is fine`)).toEqual(
      ['rule-a', 'plugin/rule-b'],
    );
  });

  it('counts a directive that names no rule as a disable of every rule', () => {
    expect(rulesOfComment(` ${DISABLE} -- everything`)).toEqual([ALL_RULES]);
  });

  it('ignores a comment that only mentions a directive', () => {
    expect(rulesOfComment(` see ${DISABLE}-next-line in the guide`)).toEqual([]);
  });

  it('ignores an enable directive', () => {
    expect(rulesOfComment(' eslint-enable rule-a')).toEqual([]);
  });
});

describe('inlineDisables', () => {
  it('counts line, block and JSX comments, one entry per rule', () => {
    const text = [
      `// ${DISABLE}-next-line rule-a -- reason`,
      'const a = 1;',
      `const b = 2; /* ${DISABLE}-line rule-b, rule-c */`,
      `const c = <div>{/* ${DISABLE}-next-line rule-d */}<span /></div>;`,
    ].join('\n');

    expect(inlineDisables('file.tsx', text).sort()).toEqual([
      'rule-a',
      'rule-b',
      'rule-c',
      'rule-d',
    ]);
  });

  it('does not count a directive inside a string or a template', () => {
    const text = [
      `const s = '// ${DISABLE}-next-line rule-a';`,
      `const t = \`/* ${DISABLE} rule-b */\`;`,
    ].join('\n');

    expect(inlineDisables('file.ts', text)).toEqual([]);
  });

  it('counts a directive at the end of the file', () => {
    expect(inlineDisables('file.js', `export {};\n// ${DISABLE}-line rule-a`)).toEqual(['rule-a']);
  });
});

describe('countSuppressions', () => {
  it('sums the counts of each rule by file', () => {
    const json: unknown = JSON.parse(suppressions({ 'a.ts': { r1: 2, r2: 1 }, 'b.ts': { r1: 3 } }));

    const result = countSuppressions(json);

    expect(Object.fromEntries(result.get('r1') ?? [])).toEqual({ 'a.ts': 2, 'b.ts': 3 });
    expect(Object.fromEntries(result.get('r2') ?? [])).toEqual({ 'a.ts': 1 });
  });

  it('refuses a file that is not an object of files', () => {
    expect(() => countSuppressions([1, 2])).toThrow(/not an object of files/);
  });
});

describe('compareCounts', () => {
  it('lists a rule that rose with the files where it rose', () => {
    const before = counts({ r1: { 'a.ts': 2, 'b.ts': 1 } });
    const after = counts({ r1: { 'a.ts': 1, 'b.ts': 3 } });

    const { increases, decreases } = compareCounts(before, after);

    expect(increases).toEqual([
      { rule: 'r1', before: 3, after: 4, files: [{ file: 'b.ts', before: 1, after: 3 }] },
    ]);
    expect(decreases).toEqual([]);
  });

  it('sees no change when a suppression becomes an inline disable of the same rule', () => {
    const before = countSuppressions(JSON.parse(suppressions({ 'a.ts': { r1: 1 } })));
    const after = countInline([{ path: 'a.ts', text: `// ${DISABLE}-next-line r1 -- why\nx();` }]);

    expect(compareCounts(before, after)).toEqual({ increases: [], decreases: [] });
  });

  it('lists a rule that went down as a decrease', () => {
    const { increases, decreases } = compareCounts(
      counts({ r1: { 'a.ts': 2 } }),
      counts({ r1: { 'a.ts': 1 } }),
    );

    expect(increases).toEqual([]);
    expect(decreases.map((d) => [d.rule, d.before, d.after])).toEqual([['r1', 2, 1]]);
  });
});

describe('lintRatchet against a base commit', () => {
  let repo: TestRepo;
  let base: string;

  beforeEach(() => {
    repo = makeRepo();
    repo.write({
      'eslint-suppressions.json': suppressions({ 'apps/web/src/a.ts': { r1: 2 } }),
      'apps/web/src/a.ts': 'export const a = 1;\n',
      'apps/web/test/b.test.ts': `// ${DISABLE}-next-line r2 -- reason\nexport {};\n`,
    });
    base = repo.commit('base');
  });

  afterEach(() => repo.remove());

  it('passes and lists the decrease when a suppression is fixed', () => {
    repo.write({ 'eslint-suppressions.json': suppressions({ 'apps/web/src/a.ts': { r1: 1 } }) });

    const report = lintRatchet(repo.git, resolveBase(repo.git, base), NO_BASELINE);

    expect(report.errors).toEqual([]);
    expect(report.lines).toContain('  down: r1 2 -> 1');
  });

  it('fails when an inline disable of a rule is added, naming the file', () => {
    repo.write({ 'apps/web/src/c.ts': `// ${DISABLE}-next-line r1 -- reason\nexport {};\n` });

    const report = lintRatchet(repo.git, resolveBase(repo.git, base), NO_BASELINE);

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/^r1 rose from 2 to 3\.\n {4}apps\/web\/src\/c\.ts: 0 -> 1/);
  });

  it('fails when a suppression moves into an inline disable of another rule', () => {
    repo.write({
      'eslint-suppressions.json': suppressions({ 'apps/web/src/a.ts': { r1: 1 } }),
      'apps/web/src/a.ts': `// ${DISABLE}-next-line r3 -- reason\nexport const a = 1;\n`,
    });

    const report = lintRatchet(repo.git, resolveBase(repo.git, base), NO_BASELINE);

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/^r3 rose from 0 to 1/);
  });

  it('ignores a disable in a test fixture', () => {
    repo.write({ 'tools/ci/test/fixtures/x.ts': `// ${DISABLE}-next-line r1\nexport {};\n` });

    const report = lintRatchet(repo.git, resolveBase(repo.git, base), NO_BASELINE);

    expect(report.errors).toEqual([]);
  });
});

describe('lintRatchet with no base commit', () => {
  let repo: TestRepo;

  beforeEach(() => {
    repo = makeRepo();
    repo.write({
      'eslint-suppressions.json': suppressions({ 'apps/web/src/a.ts': { r1: 2 } }),
      'apps/web/src/a.ts': 'export const a = 1;\n',
    });
    repo.commit('only commit');
  });

  afterEach(() => repo.remove());

  it('says origin/main is missing and compares with the baseline file', () => {
    const base = resolveBase(repo.git, undefined);

    const report = lintRatchet(repo.git, base, { ...NO_BASELINE, lint: { r1: 2 } });

    expect(base.kind).toBe('baseline');
    expect(report.warnings).toEqual([expect.stringMatching(/git fetch origin main/)]);
    expect(report.errors).toEqual([]);
  });

  it('fails a rule over the baseline', () => {
    const report = lintRatchet(repo.git, resolveBase(repo.git, undefined), {
      ...NO_BASELINE,
      lint: { r1: 1 },
    });

    expect(report.errors).toEqual([expect.stringMatching(/^lint r1: 2, over the 1 in/)]);
  });

  it('warns, never fails, when the baseline is higher than today', () => {
    const report = lintRatchet(repo.git, resolveBase(repo.git, undefined), {
      ...NO_BASELINE,
      lint: { r1: 5 },
    });

    expect(report.errors).toEqual([]);
    expect(report.warnings).toContainEqual(
      expect.stringMatching(/stale: lint r1 is 2.*pnpm rules:baseline/),
    );
  });
});
