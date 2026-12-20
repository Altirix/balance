/*
 * A Vitest reporter that lists the tests that failed and then passed on a retry. CI runs the
 * unit tests with `--retry 2`; this report keeps a flaky test visible (a table in the GitHub step
 * summary, `test-results/flaky.json` for the artifact) and fails the run when the test is not in
 * tools/ci/known-flaky.json. That list may only shrink (`pnpm rules:check`, check `flaky`).
 * A flaky test is a bug, in the test or in the code (docs/guide/developer-guide.md, section 10.5).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter, TestCase } from 'vitest/node';
import { hasShape, isTexts } from './config.js';

/** One test that passed only after a retry. */
export interface FlakyTest {
  project: string;
  file: string;
  name: string;
  retries: number;
  /** The first line of the error of the first failed attempt, to find the cause from CI. */
  error: string;
}

export const KNOWN_FLAKY_FILE = 'tools/ci/known-flaky.json';

/** The ID of a test in the known list: `<file> > <full test name>`. */
export const flakyId = (t: Pick<FlakyTest, 'file' | 'name'>) => `${t.file} > ${t.name}`;

/** The test IDs of a known-flaky.json text. */
export function knownFlakyOf(text: string): string[] {
  const json: unknown = JSON.parse(text);
  if (!hasShape(json, { tests: isTexts }))
    throw new Error(`${KNOWN_FLAKY_FILE} needs a "tests" list of strings`);
  return json.tests;
}

/** The flaky tests that are not in the known list: each one fails the run. */
export const newlyFlaky = (tests: readonly FlakyTest[], known: readonly string[]) =>
  tests.filter((t) => !known.includes(flakyId(t)));

/** The step summary section for the flaky tests, or null when there are none. */
export function flakyMarkdown(tests: readonly FlakyTest[]): string | null {
  if (tests.length === 0) return null;
  const cell = (text: string) => text.replaceAll('|', '\\|');
  const rows = tests.map(
    (t) => `| ${t.project} | \`${t.file}\` | ${cell(t.name)} | ${t.retries} | ${cell(t.error)} |`,
  );
  return [
    `### Flaky tests: ${tests.length}`,
    '',
    'These failed at first and passed on a retry. Fix them: each one is a bug in the test or the code.',
    '',
    '| Project | File | Test | Retries | First error |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

/** Why the run fails: the flaky tests that are not known, or null when every one is. */
export function newlyFlakyError(tests: readonly FlakyTest[]): string | null {
  if (tests.length === 0) return null;
  return [
    `Failed: ${tests.length} test(s) passed only on a retry and are not in ${KNOWN_FLAKY_FILE}:`,
    ...tests.map((t) => `- ${flakyId(t)}`),
    'Fix each one (replay the order with --sequence.shuffle --sequence.seed=<run ID>). Do not add it to the list.',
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
      error: (testCase.result().errors?.[0]?.message ?? '').split('\n')[0]?.slice(0, 300) ?? '',
    });
  }

  onTestRunEnd(): void {
    const outDir = path.join(this.root, 'test-results');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'flaky.json'), `${JSON.stringify(this.flaky, null, 2)}\n`);
    const markdown = flakyMarkdown(this.flaky);
    if (markdown === null) return;
    const knownFile = path.join(this.root, KNOWN_FLAKY_FILE);
    const known = existsSync(knownFile) ? knownFlakyOf(readFileSync(knownFile, 'utf8')) : [];
    const error = newlyFlakyError(newlyFlaky(this.flaky, known));
    const text = error === null ? markdown : `${markdown}\n${error}`;
    process.stderr.write(`\n${text}\n`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) appendFileSync(summary, `${text}\n`);
    if (error !== null) process.exitCode = 1;
  }
}
