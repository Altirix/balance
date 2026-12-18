/*
 * A Vitest reporter that lists the tests that failed and then passed on a retry. CI runs the
 * unit tests with `--retry 2`, so a flaky test no longer fails the run, and this report keeps it
 * visible: a table in the GitHub step summary and `test-results/flaky.json` for the artifact.
 * A flaky test is a bug, in the test or in the code (docs/guide/developer-guide.md, section 10.5).
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter, TestCase } from 'vitest/node';

/** One test that passed only after a retry. */
export interface FlakyTest {
  project: string;
  file: string;
  name: string;
  retries: number;
}

/** The step summary section for the flaky tests, or null when there are none. */
export function flakyMarkdown(tests: readonly FlakyTest[]): string | null {
  if (tests.length === 0) return null;
  const rows = tests.map(
    (t) => `| ${t.project} | \`${t.file}\` | ${t.name.replaceAll('|', '\\|')} | ${t.retries} |`,
  );
  return [
    `### Flaky tests: ${tests.length}`,
    '',
    'These failed at first and passed on a retry. Fix them: each one is a bug in the test or the code.',
    '',
    '| Project | File | Test | Retries |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

// eslint-disable-next-line no-restricted-exports -- Vitest loads a reporter file by default export
export default class FlakyReporter implements Reporter {
  private readonly flaky: FlakyTest[] = [];
  private root = process.cwd();

  onInit(vitest: { config: { root: string } }): void {
    this.root = vitest.config.root;
  }

  onTestCaseResult(testCase: TestCase): void {
    const diagnostic = testCase.diagnostic();
    if (diagnostic?.flaky !== true) return;
    this.flaky.push({
      project: testCase.project.name,
      file: path.relative(this.root, testCase.module.moduleId),
      name: testCase.fullName,
      retries: diagnostic.retryCount,
    });
  }

  onTestRunEnd(): void {
    const outDir = path.join(this.root, 'test-results');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'flaky.json'), `${JSON.stringify(this.flaky, null, 2)}\n`);
    const markdown = flakyMarkdown(this.flaky);
    if (markdown === null) return;
    process.stderr.write(`\n${markdown}\n`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) appendFileSync(summary, `${markdown}\n`);
  }
}
