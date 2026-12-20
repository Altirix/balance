/*
 * May a pull request merge past its red checks? Only when each failing check also fails on main
 * for the same screens, and the pull request touches none of them (docs/guide/developer-guide.md,
 * 10.9). This compares the pull request's latest CI run with main's latest finished one. A red or
 * unfinished run of another workflow on the same commit is never safe: only CI's jobs compare.
 *
 * Usage: pnpm ci:red-vs-main --pr <number> [--repo <owner>/<name>] [--report-only]
 *        pnpm ci:red-vs-main --run <run id> ...   (CI's own `red-vs-main` job)
 * It reads GitHub with `gh api`. Exit 0: safe or all green; 1: not safe; 2: the run is not done.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { hasShape, isNumber, isText, runIfMain } from './config';
import { loadDriftList, scoresFromLog, SCORES_MARK } from './design-review/drift';
import { loadDesignMap, type DesignScreen } from './design-review/map';
import { readE2eFailures, type E2eFailure } from './e2e-failures';

export interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

/** What one CI run says about its failures, read from its jobs and their logs. */
export interface RunReport {
  jobs: Job[];
  /** Failed e2e tests of each e2e job, by job name; undefined when its log has no report line. */
  e2e: Record<string, E2eFailure[] | undefined>;
  /** The failed unit tests from the `coverage` job's log, as `<file> > <name>`. */
  unit: string[];
  /** Spec 49's drift scores, `<screen>.<theme>` → percent. */
  scores: Record<string, number>;
}

export interface ChangedFile {
  path: string;
  patch?: string;
}

export interface Finding {
  check: string;
  ok: boolean;
  why: string;
}

export interface WorkflowRun {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required']);
/** Jobs whose failures follow another job's: judged with it, never on their own. */
const FOLLOWERS = new Set(['design-compare', 'red-vs-main', 'CI result']);
const UNTOUCHED = 'fails on main too, untouched';

const isRed = (conclusion: string | null) => conclusion !== null && FAILED.has(conclusion);
export const isFailed = (job: Job) => isRed(job.conclusion);
const isE2e = (name: string) => name.startsWith('e2e (');
const isUnit = (name: string) => name.startsWith('unit (') || name === 'coverage';
const finding = (check: string, why: string | undefined): Finding => ({
  check,
  ok: why === undefined,
  why: why ?? UNTOUCHED,
});

/** The runs of workflows other than CI: each red or unfinished one is never safe. */
export function judgeOtherWorkflows(runs: readonly WorkflowRun[]): Finding[] {
  return runs
    .filter((run) => run.name !== 'CI')
    .flatMap((run) =>
      run.status !== 'completed'
        ? [finding(run.name, `still running, try again when it is done: ${run.html_url}`)]
        : isRed(run.conclusion)
          ? [finding(run.name, `red, and only CI is compared with main: ${run.html_url}`)]
          : [],
    );
}

/** The failed unit tests in a Vitest log: its `FAIL  <file> > <name>` lines. */
export function unitFailuresFromLog(log: string): string[] {
  const found = new Set<string>();
  for (const raw of log.split('\n')) {
    // eslint-disable-next-line no-control-regex -- colour codes are what is removed
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '');
    const match = /\sFAIL\s+(?:\|[^|]+\|\s+)?(\S+\s+>\s+.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) found.add(match[1].replace(/\s+\[[^\]]*\]$/, ''));
  }
  return [...found].sort();
}

const testKey = (f: E2eFailure) => `[${f.project}] ${f.file} › ${f.title}`;

/**
 * How the pull request touches a step (a screen of spec 49) of a failing test, or undefined when
 * it does not: it changes the screen's boards, or names the screen in screens.json, drift.json
 * or the spec.
 */
export function touchOf(
  step: string,
  specFile: string,
  changed: readonly ChangedFile[],
  screens: readonly DesignScreen[],
): string | undefined {
  const boards = Object.values(screens.find((s) => s.id === step)?.boards ?? {});
  const board = changed.find(({ path: p }) =>
    boards.some(
      (b) =>
        p === `docs/design/canvas/boards/${b}.dc.html` ||
        (p.startsWith('docs/design/boards/') && p.endsWith(`/${b}.png`)),
    ),
  );
  if (board !== undefined) return `changes its board ${board.path}`;
  const quoted = new RegExp(
    `^[+-].*['"\`]${step.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['".\`]`,
    'm',
  );
  const named = changed.find(
    (f) =>
      ['docs/design/screens.json', 'docs/design/drift.json', specFile].includes(f.path) &&
      quoted.test(f.patch ?? ''),
  );
  return named && `names it in ${named.path}`;
}

interface E2eContext {
  pr: RunReport;
  main: RunReport;
  changed: readonly ChangedFile[];
  screens: readonly DesignScreen[];
  /** Drift points two runs of the same screen may differ by (`tolerance` of drift.json). */
  noise: number;
}

/**
 * Why a failing step (a screen of spec 49) is the pull request's own: it passes on main, the
 * pull request touches it, or its light drift moved by more than the run-to-run noise.
 */
function stepOwnership(step: string, failure: E2eFailure, onMain: E2eFailure, c: E2eContext) {
  if (!onMain.steps.includes(step)) return 'this step passes on main';
  const touch = touchOf(step, `tests/e2e/${failure.file}`, c.changed, c.screens);
  if (touch !== undefined) return `the pull request ${touch}`;
  const [ours, theirs] = [c.pr.scores[`${step}.light`], c.main.scores[`${step}.light`]];
  if (ours !== undefined && theirs !== undefined && Math.abs(ours - theirs) > c.noise)
    return `drift ${ours} here, ${theirs} on main: the pull request changes how it looks`;
  return undefined;
}

/** An error outside every step needs the same error on main and an untouched spec. */
function errorOwnership(error: string, failure: E2eFailure, onMain: E2eFailure, c: E2eContext) {
  if (!onMain.errors.includes(error)) return 'main fails this test, but not with this error';
  if (c.changed.some((f) => f.path === `tests/e2e/${failure.file}`))
    return 'the pull request changes this spec';
  return undefined;
}

function judgeE2e(c: E2eContext): Finding[] {
  const onMain = new Map(
    Object.values(c.main.e2e).flatMap((list) => (list ?? []).map((f) => [testKey(f), f] as const)),
  );
  return Object.entries(c.pr.e2e).flatMap(([job, list]) => {
    if (list === undefined)
      return [finding(job, 'failed before its tests reported (no E2E_FAILURES line)')];
    if (list.length === 0)
      return [finding(job, 'failed, but no test failed: a step of the job broke')];
    return list.flatMap((failure) => {
      const check = `${job}: ${failure.file} › ${failure.title}`;
      const main = onMain.get(testKey(failure));
      if (main === undefined) return [finding(check, 'passes on main')];
      return [
        ...failure.steps.map((step) =>
          finding(`${check} › ${step}`, stepOwnership(step, failure, main, c)),
        ),
        ...failure.errors.map((error) =>
          finding(`${check} › ${error}`, errorOwnership(error, failure, main, c)),
        ),
      ];
    });
  });
}

function judgeUnit(pr: RunReport, main: RunReport, changed: readonly ChangedFile[]): Finding[] {
  const coverage = pr.jobs.find((j) => j.name === 'coverage');
  if (coverage?.status !== 'completed' || coverage.conclusion === 'skipped')
    return [finding('unit', 'the coverage job did not run, so the failed tests are unknown')];
  if (pr.unit.length === 0)
    return [finding('unit', 'failed with no failed test listed (coverage floor or a broken step)')];
  return pr.unit.map((test) => {
    const file = test.split(/\s+>\s+/)[0] ?? '';
    const why = !main.unit.includes(test)
      ? 'passes on main'
      : changed.some((f) => f.path.endsWith(file))
        ? 'the pull request changes this test file'
        : undefined;
    return finding(`unit: ${test}`, why);
  });
}

/** Each red check of the pull request, and whether it may be merged past. */
export function judge(
  pr: RunReport,
  main: RunReport,
  changed: readonly ChangedFile[],
  screens: readonly DesignScreen[] = loadDesignMap().screens,
  noise: number = loadDriftList().tolerance,
): Finding[] {
  const failing = pr.jobs.filter((j) => isFailed(j) && !FOLLOWERS.has(j.name));
  return [
    ...failing
      .filter((j) => !isE2e(j.name) && !isUnit(j.name))
      .map((job) =>
        finding(
          job.name,
          main.jobs.some((j) => j.name === job.name && isFailed(j))
            ? 'fails on main too, but it has no screens to compare: look by hand'
            : 'passes on main',
        ),
      ),
    ...(failing.some((j) => isUnit(j.name)) ? judgeUnit(pr, main, changed) : []),
    ...(failing.some((j) => isE2e(j.name)) ? judgeE2e({ pr, main, changed, screens, noise }) : []),
  ];
}

/** The report for a person, in Markdown, ending with the verdict. */
export function reportMarkdown(
  findings: readonly Finding[],
  prRun: string,
  mainRun: string,
): string {
  const safe = findings.every((f) => f.ok);
  const verdict =
    findings.length === 0
      ? 'Nothing is red.'
      : safe
        ? 'Unrelated, safe to merge: every red check also fails on main for the same screens, and the pull request touches none of them.'
        : 'Not safe to merge past red: fix the checks marked "no", or wait for main.';
  const rows = findings.map(
    (f) =>
      `| ${f.ok ? 'yes' : 'no'} | ${f.check.replaceAll('|', '\\|')} | ${f.why.replaceAll('|', '\\|')} |`,
  );
  return [
    '### Red checks against main',
    '',
    `Pull request run ${prRun}, main run ${mainRun}.`,
    '',
    ...(rows.length === 0 ? [] : ['| Safe | Check | Why |', '| --- | --- | --- |', ...rows, '']),
    `**${verdict}**`,
    '',
  ].join('\n');
}

function ghText(path: string): string {
  const run = (flags: string[]) =>
    execFileSync('gh', ['api', ...flags, path], { encoding: 'utf8', maxBuffer: 1 << 28 });
  try {
    return run([]);
  } catch (error) {
    // Job logs hold colour codes: newer gh prints them only when told it may (older gh has no
    // such flag, so it is only passed on that refusal).
    const stderr = hasShape(error, { stderr: () => true }) ? String(error.stderr) : '';
    if (!stderr.includes('--allow-escape-sequences')) throw error;
    return run(['--allow-escape-sequences']);
  }
}

function wrongShape(what: string): never {
  throw new Error(`GitHub sent something that is not ${what}.`);
}

type Shape = Record<string, (value: unknown) => boolean>;

/** GitHub's answer at `path`, or its field `key`. */
function ghAt(path: string, key = ''): unknown {
  const answer: unknown = JSON.parse(ghText(path));
  return key === '' ? answer : Reflect.get(Object(answer), key);
}

function gh<S extends Shape>(path: string, shape: S, what: string, key = '') {
  const value = ghAt(path, key);
  return hasShape(value, shape) ? value : wrongShape(what);
}

function ghList<S extends Shape>(path: string, key: string, shape: S, what: string) {
  const list = ghAt(path, key);
  if (!Array.isArray(list)) return wrongShape('a list');
  return list.map((item: unknown) => (hasShape(item, shape) ? item : wrongShape(what)));
}

const isConclusion = (value: unknown) => value === null || isText(value);
const JOB = { id: isNumber, name: isText, status: isText, conclusion: isConclusion };
const WORKFLOW_RUN = { name: isText, status: isText, conclusion: isConclusion, html_url: isText };
/** `pull_requests` is empty once the pull request is merged, and for a fork's. */
const RUN = {
  id: isNumber,
  head_sha: isText,
  html_url: isText,
  conclusion: isConclusion,
  pull_requests: Array.isArray,
};

type Run = ReturnType<typeof gh<typeof RUN>>;

const prNumbers = (run: Run) =>
  run.pull_requests.flatMap((pr: unknown) =>
    hasShape(pr, { number: isNumber }) ? [pr.number] : [],
  );

function repoName(): string {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
  const match = /github\.com[/:]([^/]+\/[^/.\s]+)/.exec(url);
  if (match?.[1] === undefined) throw new Error('Pass --repo <owner>/<name>.');
  return match[1];
}

function report(repo: string, jobs: Job[], wanted: (job: Job) => boolean): RunReport {
  const out: RunReport = { jobs, e2e: {}, unit: [], scores: {} };
  for (const job of jobs.filter(wanted)) {
    const log = ghText(`repos/${repo}/actions/jobs/${job.id}/logs`);
    if (isE2e(job.name)) {
      const failures = readE2eFailures(log);
      if (isFailed(job) || failures !== undefined) out.e2e[job.name] = failures;
      if (log.includes(`${SCORES_MARK}{`)) Object.assign(out.scores, scoresFromLog(log));
    }
    if (job.name === 'coverage') out.unit = unitFailuresFromLog(log);
  }
  return out;
}

/** Every workflow's latest run on the commit, by workflow name (a re-run replaces a run). */
function otherRuns(repo: string, headSha: string): WorkflowRun[] {
  const runs = ghList(
    `repos/${repo}/actions/runs?head_sha=${headSha}&event=pull_request&per_page=100`,
    'workflow_runs',
    WORKFLOW_RUN,
    'a workflow run',
  );
  const latest = new Map<string, WorkflowRun>();
  // GitHub lists the newest run first.
  for (const run of runs) if (!latest.has(run.name)) latest.set(run.name, run);
  return [...latest.values()];
}

const jobsOf = (repo: string, runId: number): Job[] =>
  ghList(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, 'jobs', JOB, 'a job');

function changedFiles(repo: string, pr: number): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (let page = 1; ; page++) {
    const path = `repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`;
    const batch = ghList(path, '', { filename: isText }, 'a changed file');
    files.push(
      ...batch.map((f) => ({
        path: f.filename,
        ...(hasShape(f, { patch: isText }) ? { patch: f.patch } : {}),
      })),
    );
    if (batch.length < 100) return files;
  }
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** The pull request's CI run and number, from `--run` or from `--pr`'s head commit. */
function pullRequestRun(repo: string): { run: Run; number: number } {
  const given = arg('--pr');
  const runId = arg('--run');
  let run: Run;
  if (runId !== undefined) {
    run = gh(`repos/${repo}/actions/runs/${runId}`, RUN, 'a workflow run');
  } else {
    const pull = `repos/${repo}/pulls/${given ?? wrongShape('a pull request: pass --pr')}`;
    const head = gh(pull, { sha: isText }, 'a pull request', 'head').sha;
    const runs = `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=5`;
    run =
      ghList(runs, 'workflow_runs', RUN, 'a workflow run')[0] ??
      wrongShape(`a CI run of ${head} (none yet)`);
  }
  const number = given === undefined ? prNumbers(run)[0] : Number(given);
  if (number === undefined || Number.isNaN(number))
    throw new Error('Pass --pr <number>: the run names no pull request.');
  return { run, number };
}

/** main's latest CI run that finished, green or red: nightly or started by hand. */
function mainRun(repo: string): Run {
  const runs = ghList(
    `repos/${repo}/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=20`,
    'workflow_runs',
    RUN,
    'a workflow run',
  );
  return (
    runs.find((r) => r.conclusion === 'success' || r.conclusion === 'failure') ??
    wrongShape('a finished CI run on main')
  );
}

function main(): void {
  const repo = arg('--repo') ?? repoName();
  const reportOnly = process.argv.includes('--report-only');
  const { run, number } = pullRequestRun(repo);
  const prJobs = jobsOf(repo, run.id).filter((j) => !FOLLOWERS.has(j.name));
  if (prJobs.some((j) => j.status !== 'completed')) {
    console.log(`CI run ${run.html_url} is still running: try again when it is done.`);
    process.exitCode = reportOnly ? 0 : 2;
    return;
  }
  const base = mainRun(repo);
  const failing = prJobs.filter(isFailed);
  const needsE2e = failing.some((j) => isE2e(j.name));
  const needsUnit = failing.some((j) => isUnit(j.name));
  const wanted = (j: Job) => (needsE2e && isE2e(j.name)) || (needsUnit && j.name === 'coverage');
  // Only the pull request's failed e2e jobs: a passing one has nothing to compare.
  const pr = report(repo, prJobs, (j) => wanted(j) && (!isE2e(j.name) || isFailed(j)));
  const findings = [
    ...judge(
      pr,
      report(repo, jobsOf(repo, base.id), wanted),
      failing.length === 0 ? [] : changedFiles(repo, number),
    ),
    ...judgeOtherWorkflows(otherRuns(repo, run.head_sha)),
  ];
  const markdown = reportMarkdown(
    findings,
    run.html_url,
    `${base.html_url} (${base.head_sha.slice(0, 7)})`,
  );
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  const safe = findings.every((f) => f.ok);
  if (process.env.GITHUB_ACTIONS && findings.length > 0)
    console.log(
      safe
        ? '::notice title=Red checks::Unrelated, safe to merge: every red check also fails on main for the same screens.'
        : '::warning title=Red checks::Not safe to merge past red: see the red-vs-main job summary.',
    );
  if (!safe && !reportOnly) process.exitCode = 1;
}

runIfMain(import.meta.url, main);
