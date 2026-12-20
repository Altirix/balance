import { describe, expect, it } from 'vitest';
import type { DesignScreen } from '../src/design-review/map';
import { failedSteps, readE2eFailures, type E2eFailure } from '../src/e2e-failures';
import {
  judge,
  reportMarkdown,
  touchOf,
  unitFailuresFromLog,
  type Job,
  type RunReport,
} from '../src/red-vs-main';

const SCREENS: DesignScreen[] = [
  { id: 'balances', route: '/group', boards: { light: 'Main', dark: 'BalancesDark' } },
  {
    id: 'add-expense',
    route: '/group/new',
    boards: { light: 'AddExpense', dark: 'AddExpenseDark' },
  },
];

/** The 1-point run-to-run noise of docs/design/drift.json's `tolerance`. */
const NOISE = 1;

const job = (name: string, conclusion: 'success' | 'failure' | 'skipped'): Job => ({
  id: 1,
  name,
  status: 'completed',
  conclusion,
});

const spec49 = (steps: string[], errors: string[] = []): E2eFailure => ({
  project: 'design',
  file: 'specs/49-design-match.spec.ts',
  title: 'the app shows what each design board shows, part 2 of 5',
  steps,
  errors,
});

const designRed = (failures: E2eFailure[], scores: Record<string, number> = {}): RunReport => ({
  jobs: [job('check', 'success'), job('e2e (design-1)', 'failure')],
  e2e: { 'e2e (design-1)': failures },
  unit: [],
  scores,
});

describe('a red e2e job against main', () => {
  it('is safe when main fails the same screen and the pull request leaves it alone', () => {
    const pr = designRed([spec49(['balances'])], { 'balances.light': 9.1 });
    const main = designRed([spec49(['balances', 'add-expense'])], { 'balances.light': 9.3 });

    const findings = judge(pr, main, [{ path: 'apps/api/src/server.ts' }], SCREENS, NOISE);

    expect(findings.map((f) => f.ok)).toEqual([true]);
  });

  it('is not safe when the failing screen passes on main', () => {
    const pr = designRed([spec49(['add-expense'])]);
    const main = designRed([spec49(['balances'])]);

    const findings = judge(pr, main, [], SCREENS, NOISE);

    expect(findings).toEqual([
      expect.objectContaining({ ok: false, why: 'this step passes on main' }),
    ]);
  });

  it('is not safe when the failing test passes on main', () => {
    const pr = designRed([spec49(['balances'])]);
    const main: RunReport = { ...designRed([]), jobs: [job('e2e (design-1)', 'success')] };

    const findings = judge(pr, main, [], SCREENS, NOISE);

    expect(findings).toEqual([expect.objectContaining({ ok: false, why: 'passes on main' })]);
  });

  it("is not safe when the pull request redraws the failing screen's board", () => {
    const pr = designRed([spec49(['balances'])]);
    const main = designRed([spec49(['balances'])]);

    const findings = judge(
      pr,
      main,
      [{ path: 'docs/design/boards/dark/mobile/BalancesDark.png' }],
      SCREENS,
      NOISE,
    );

    expect(findings[0]?.ok).toBe(false);
  });

  it("is not safe when the failing screen drifts by more than the noise from main's score", () => {
    const pr = designRed([spec49(['balances'])], { 'balances.light': 14 });
    const main = designRed([spec49(['balances'])], { 'balances.light': 9 });

    const findings = judge(
      pr,
      main,
      [{ path: 'apps/web/src/features/balances/Row.tsx' }],
      SCREENS,
      NOISE,
    );

    expect(findings[0]?.why).toMatch(/changes how it looks/);
  });

  it('is not safe when the test fails outside a step with an error main does not have', () => {
    const pr = designRed([spec49(['balances'], ['Error: console errors and CSP violations'])]);
    const main = designRed([spec49(['balances'])]);

    const findings = judge(pr, main, [], SCREENS, NOISE);

    expect(findings.filter((f) => !f.ok).map((f) => f.why)).toEqual([
      'main fails this test, but not with this error',
    ]);
  });

  it('is not safe when the job failed before its tests reported', () => {
    const pr: RunReport = { ...designRed([]), e2e: { 'e2e (design-1)': undefined } };

    const findings = judge(pr, designRed([spec49(['balances'])]), [], SCREENS, NOISE);

    expect(findings[0]?.ok).toBe(false);
  });
});

describe('a red check with no screens', () => {
  it('is not safe even when main fails it too', () => {
    const red: RunReport = { jobs: [job('check', 'failure')], e2e: {}, unit: [], scores: {} };

    const findings = judge(red, red, [], SCREENS, NOISE);

    expect(findings).toEqual([expect.objectContaining({ check: 'check', ok: false })]);
  });

  it('is not counted when it only follows the e2e jobs (design-compare)', () => {
    const pr: RunReport = {
      jobs: [job('design-compare', 'failure')],
      e2e: {},
      unit: [],
      scores: {},
    };

    expect(judge(pr, pr, [], SCREENS, NOISE)).toEqual([]);
  });
});

describe('a red unit test against main', () => {
  const unitRed = (unit: string[]): RunReport => ({
    jobs: [job('unit (2)', 'failure'), job('coverage', 'failure')],
    e2e: {},
    unit,
    scores: {},
  });

  it('is safe when main fails the same test and its file is untouched', () => {
    const test = 'apps/web/test/a.test.ts > the sheet > closes';

    const findings = judge(
      unitRed([test]),
      unitRed([test]),
      [{ path: 'README.md' }],
      SCREENS,
      NOISE,
    );

    expect(findings.map((f) => f.ok)).toEqual([true]);
  });

  it('is not safe when the pull request changes the failing test file', () => {
    const test = 'apps/web/test/a.test.ts > the sheet > closes';

    const findings = judge(
      unitRed([test]),
      unitRed([test]),
      [{ path: 'apps/web/test/a.test.ts' }],
      SCREENS,
      NOISE,
    );

    expect(findings[0]?.why).toBe('the pull request changes this test file');
  });

  it('is not safe when no failed test is listed (the coverage floor failed)', () => {
    const findings = judge(unitRed([]), unitRed([]), [], SCREENS, NOISE);

    expect(findings[0]?.ok).toBe(false);
  });
});

describe('whether a pull request touches a screen', () => {
  it('sees the screen named in a changed line of drift.json', () => {
    const patch =
      '@@ -3 +3 @@\n-    "balances.light": { "max": 4,\n+    "balances.light": { "max": 9,';

    const touch = touchOf(
      'balances',
      'tests/e2e/specs/49-design-match.spec.ts',
      [{ path: 'docs/design/drift.json', patch }],
      SCREENS,
    );

    expect(touch).toBe('names it in docs/design/drift.json');
  });

  it("does not take a screen whose id starts another screen's id for that screen", () => {
    const patch = "@@ -1 +1 @@\n+      'balances-desktop': async (page) => {";

    const touch = touchOf(
      'balances',
      'tests/e2e/specs/49-design-match.spec.ts',
      [{ path: 'tests/e2e/specs/49-design-match.spec.ts', patch }],
      SCREENS,
    );

    expect(touch).toBeUndefined();
  });
});

describe('the logs', () => {
  it('reads the failed tests that the e2e reporter printed, after the log timestamp', () => {
    const failure = spec49(['balances']);
    const log = `2026-12-18T11:46:39.15Z   2 failed\n2026-12-18T11:46:39.16Z E2E_FAILURES ${JSON.stringify([failure])}\n`;

    expect(readE2eFailures(log)).toEqual([failure]);
  });

  it('has no failures to read when the job stopped before the reporter printed', () => {
    expect(
      readE2eFailures('2026-12-18T11:46:39Z ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL\n'),
    ).toBeUndefined();
  });

  it('reads the failed unit tests from a Vitest log with colour codes and a project name', () => {
    const log = [
      '2026-12-18T11:00:00Z \u001b[31m FAIL \u001b[39m |@balance/web| test/a.test.ts > the sheet > closes',
      '2026-12-18T11:00:00Z  ✓ test/b.test.ts > opens',
    ].join('\n');

    expect(unitFailuresFromLog(log)).toEqual(['test/a.test.ts > the sheet > closes']);
  });
});

describe('where an e2e test failed', () => {
  it('names the outermost step around an error, without "(its changes only)"', () => {
    const steps = [
      {
        title: 'balances (its changes only)',
        category: 'test.step',
        steps: [
          {
            title: 'expect.soft',
            category: 'expect',
            error: { message: 'drift of balances.light' },
            steps: [],
          },
        ],
      },
    ];

    expect(failedSteps(steps)).toEqual({ steps: ['balances'], errors: [] });
  });

  it('keeps the first line of an error raised outside every step', () => {
    const steps = [
      {
        title: 'watch',
        category: 'fixture',
        error: { message: '\u001b[31mError: console errors\u001b[39m\n  at x' },
        steps: [],
      },
    ];

    expect(failedSteps(steps)).toEqual({ steps: [], errors: ['Error: console errors'] });
  });
});

describe('the report', () => {
  it('says safe to merge only when every red check is unrelated', () => {
    const text = reportMarkdown(
      [{ check: 'e2e (design-1)', ok: true, why: 'fails on main too, untouched' }],
      'run 1',
      'run 2',
    );

    expect(text).toContain('Unrelated, safe to merge');
  });

  it("says not safe when one red check is the pull request's own", () => {
    const text = reportMarkdown(
      [
        { check: 'a', ok: true, why: 'fails on main too, untouched' },
        { check: 'b', ok: false, why: 'passes on main' },
      ],
      'run 1',
      'run 2',
    );

    expect(text).toContain('Not safe to merge past red');
  });
});
