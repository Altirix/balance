import { relative } from 'node:path';
import type { FullConfig, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import {
  E2E_FAILURES_MARK,
  errorLine,
  failedSteps,
  type E2eFailure,
} from '@balance/tools-ci/e2e-failures';

/**
 * Prints the failed tests as one line of JSON at the end of a run (`E2E_FAILURES [...]`), with the
 * step each error was raised in: for spec 49 that is the screen. `pnpm ci:red-vs-main` reads it
 * from the job logs of a pull request and of main (docs/guide/developer-guide.md, 10.9). CI only.
 */
// eslint-disable-next-line no-restricted-exports -- Playwright loads a reporter file by default export
export default class FailureReporter implements Reporter {
  private readonly failures: E2eFailure[] = [];
  private root = process.cwd();

  onBegin(config: FullConfig): void {
    this.root = config.rootDir;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === test.expectedStatus || result.status === 'skipped') return;
    const where = failedSteps(result.steps);
    // An error that no step reports (a timeout, a worker that died) is still an error of the test.
    const errors =
      where.steps.length === 0 && where.errors.length === 0
        ? result.errors.map((error) => errorLine(error.message))
        : where.errors;
    this.failures.push({
      project: test.parent.project()?.name ?? '',
      file: relative(this.root, test.location.file).split('\\').join('/'),
      title: test.title,
      steps: where.steps,
      errors,
    });
  }

  onEnd(): void {
    process.stdout.write(`${E2E_FAILURES_MARK} ${JSON.stringify(this.failures)}\n`);
  }

  printsToStdio(): boolean {
    return false;
  }
}
