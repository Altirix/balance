/*
 * The failed end-to-end tests of a run, as one line of JSON in the job log, so a pull request's
 * red e2e jobs can be compared with main's (src/red-vs-main.ts). The Playwright reporter that
 * prints the line is tests/e2e/support/failure-reporter.ts; the shape and the parts that need no
 * Playwright are here.
 */

/** Starts the log line: `E2E_FAILURES [ ... ]`. */
export const E2E_FAILURES_MARK = 'E2E_FAILURES';

/** One failed test, and where in it it failed. */
export interface E2eFailure {
  project: string;
  /** The spec file, relative to tests/e2e, such as `specs/05-conflict.spec.ts`. */
  file: string;
  title: string;
  /**
   * The outermost `test.step` around each error, such as a screen id of spec 49. A step named
   * `<id> (its changes only)` is listed as `<id>`.
   */
  steps: string[];
  /** The first line of each error raised outside every `test.step` (a fixture, the test body). */
  errors: string[];
}

/** The part of a Playwright test step that the report reads. */
export interface StepLike {
  title: string;
  category: string;
  error?: { message?: string } | undefined;
  steps: readonly StepLike[];
}

/** The screen or step name a step title stands for. */
export function stepName(title: string): string {
  return title.replace(/ \(its changes only\)$/, '');
}

/** The first line of an error, with no colour codes, so the same error reads the same in two runs. */
export function errorLine(message: string | undefined): string {
  // eslint-disable-next-line no-control-regex -- colour codes are what is removed
  const plain = (message ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  return (
    plain
      .split('\n')
      .find((line) => line.trim() !== '')
      ?.trim() ?? '(no message)'
  );
}

/**
 * Where the errors of a test were raised: the outermost `test.step` around each error, and the
 * errors raised outside every `test.step`.
 */
export function failedSteps(steps: readonly StepLike[]): { steps: string[]; errors: string[] } {
  const named = new Set<string>();
  const loose = new Set<string>();
  const walk = (list: readonly StepLike[], outer: string | undefined): void => {
    for (const step of list) {
      const own = outer ?? (step.category === 'test.step' ? stepName(step.title) : undefined);
      if (step.error !== undefined) {
        if (own === undefined) loose.add(errorLine(step.error.message));
        else named.add(own);
      }
      walk(step.steps, own);
    }
  };
  walk(steps, undefined);
  return { steps: [...named].sort(), errors: [...loose].sort() };
}

/** Whether `value` has `key`, so `value[key]` can be read and checked. */
export function has<K extends string>(value: unknown, key: K): value is Record<K, unknown> {
  return typeof value === 'object' && value !== null && key in value;
}

const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function isE2eFailure(value: unknown): value is E2eFailure {
  return (
    has(value, 'project') &&
    has(value, 'file') &&
    has(value, 'title') &&
    has(value, 'steps') &&
    has(value, 'errors') &&
    typeof value.project === 'string' &&
    typeof value.file === 'string' &&
    typeof value.title === 'string' &&
    isTexts(value.steps) &&
    isTexts(value.errors)
  );
}

/** The failures a job log printed, or undefined when the log has no report line. */
export function readE2eFailures(log: string): E2eFailure[] | undefined {
  let found: E2eFailure[] | undefined;
  for (const line of log.split('\n')) {
    const at = line.indexOf(`${E2E_FAILURES_MARK} [`);
    if (at === -1) continue;
    const listed: unknown = JSON.parse(line.slice(at + E2E_FAILURES_MARK.length));
    if (!Array.isArray(listed) || !listed.every(isE2eFailure))
      throw new Error(`An ${E2E_FAILURES_MARK} line that is not a list of failures: ${line}`);
    found = [...(found ?? []), ...listed];
  }
  return found;
}
