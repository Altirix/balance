/*
 * May a pull request merge past its red checks? Only when each failing check also fails on main
 * for the same screens, and the pull request touches none of them (docs/guide/developer-guide.md,
 * 10.9). This compares the pull request's latest CI run with main's latest finished one and says
 * "unrelated, safe to merge" or why not. A red or unfinished run of another workflow on the same
 * commit (Database, Mutation (changed lines), CodeQL) is never safe: only CI's jobs are compared.
 *
 * Usage: pnpm ci:red-vs-main --pr <number> [--repo <owner>/<name>] [--report-only]
 *        pnpm ci:red-vs-main --run <run id> ...   (CI's own `red-vs-main` job)
 * It reads GitHub with `gh api`. Exit 0: safe or all green; 1: not safe; 2: the run is not done.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { runIfMain } from './config';
import { loadDriftList } from './design-drift';
import { loadDesignMap, type DesignScreen } from './design-map';
import { scoresFromLog, SCORES_MARK } from './design-review/drift';
import { has, readE2eFailures, type E2eFailure } from './e2e-failures';

/** A CI job as the pull request's and main's runs list it. */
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

/** A file the pull request changes, with its diff when GitHub gives one. */
export interface ChangedFile {
  path: string;
  patch?: string;
}

export interface Finding {
  check: string;
  ok: boolean;
  why: string;
}

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required']);

/** Jobs whose failures follow another job's: judged with it, never on their own. */
const FOLLOWERS = new Set(['design-compare', 'red-vs-main', 'CI result']);

export const isFailed = (job: Job) => job.conclusion !== null && FAILED.has(job.conclusion);
const isE2e = (name: string) => name.startsWith('e2e (');
const isUnit = (name: string) => name.startsWith('unit (') || name === 'coverage';

/** A run of any workflow on the pull request's commit. */
export interface WorkflowRun {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}

/**
 * The pull request's runs of workflows other than CI: each red or unfinished one is a finding
 * that is never safe, since this tool compares CI's jobs only.
 */
export function judgeOtherWorkflows(runs: readonly WorkflowRun[]): Finding[] {
  return runs
    .filter((run) => run.name !== 'CI')
    .flatMap((run): Finding[] => {
      if (run.status !== 'completed')
        return [
          {
            check: run.name,
            ok: false,
            why: `still running, try again when it is done: ${run.html_url}`,
          },
        ];
      if (run.conclusion !== null && FAILED.has(run.conclusion))
        return [
          {
            check: run.name,
            ok: false,
            why: `red, and only CI is compared with main: ${run.html_url}`,
          },
        ];
      return [];
    });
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

/** The spec 49 drift scores in a job log; none when it printed no scores. */
export function scoresIn(log: string): Record<string, number> {
  return log.includes(`${SCORES_MARK}{`) ? scoresFromLog(log) : {};
}

const testKey = (f: E2eFailure) => `[${f.project}] ${f.file} › ${f.title}`;

/** The files a screen's look comes from: its boards (pictures and sources). */
function boardFiles(screen: DesignScreen): ((path: string) => boolean)[] {
  return Object.values(screen.boards)
    .filter((b): b is string => b !== undefined)
    .flatMap((board) => [
      (p: string) => p === `docs/design/canvas/boards/${board}.dc.html`,
      (p: string) => p.startsWith('docs/design/boards/') && p.endsWith(`/${board}.png`),
    ]);
}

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
  const screen = screens.find((s) => s.id === step);
  const boards = screen === undefined ? [] : boardFiles(screen);
  const board = changed.find((f) => boards.some((is) => is(f.path)));
  if (board !== undefined) return `changes its board ${board.path}`;
  const named = changed.find(
    (f) =>
      ['docs/design/screens.json', 'docs/design/drift.json', specFile].includes(f.path) &&
      new RegExp(`^[+-].*['"\`]${step.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['".\`]`, 'm').test(
        f.patch ?? '',
      ),
  );
  return named === undefined ? undefined : `names it in ${named.path}`;
}

/** One failing step of a test (a screen of spec 49) that main's same test also fails, or not. */
function judgeStep(
  where: string,
  step: string,
  failure: E2eFailure,
  onMain: E2eFailure,
  context: E2eContext,
): Finding {
  if (!onMain.steps.includes(step))
    return { check: where, ok: false, why: 'this step passes on main' };
  const touch = touchOf(step, `tests/e2e/${failure.file}`, context.changed, context.screens);
  if (touch !== undefined) return { check: where, ok: false, why: `the pull request ${touch}` };
  const key = `${step}.light`;
  const [ours, theirs] = [context.pr.scores[key], context.main.scores[key]];
  if (ours !== undefined && theirs !== undefined && Math.abs(ours - theirs) > context.noise)
    return {
      check: where,
      ok: false,
      why: `drift ${ours} here, ${theirs} on main: the pull request changes how it looks`,
    };
  return { check: where, ok: true, why: 'fails on main too, untouched' };
}

/** An error raised outside every step: main must fail with it too, and the spec be untouched. */
function judgeLooseError(
  where: string,
  error: string,
  failure: E2eFailure,
  onMain: E2eFailure,
  changed: readonly ChangedFile[],
): Finding {
  if (!onMain.errors.includes(error))
    return { check: where, ok: false, why: 'main fails this test, but not with this error' };
  if (changed.some((f) => f.path === `tests/e2e/${failure.file}`))
    return { check: where, ok: false, why: 'the pull request changes this spec' };
  return { check: where, ok: true, why: 'fails on main too, untouched' };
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
 * The pull request's failing e2e tests against main's: each step that fails must fail on main
 * too, the pull request must not touch it, and its drift score must be main's give or take the
 * run-to-run noise; a test that fails outside every step needs the same error on main and an
 * untouched spec file.
 */
function judgeE2e(context: E2eContext): Finding[] {
  const mainFailures = new Map<string, E2eFailure>();
  for (const list of Object.values(context.main.e2e))
    for (const f of list ?? []) mainFailures.set(testKey(f), f);
  const findings: Finding[] = [];
  for (const [job, list] of Object.entries(context.pr.e2e)) {
    if (list === undefined || list.length === 0) {
      const why =
        list === undefined
          ? 'failed before its tests reported (no E2E_FAILURES line)'
          : 'failed, but no test failed: a step of the job broke';
      findings.push({ check: job, ok: false, why });
      continue;
    }
    for (const failure of list) {
      const check = `${job}: ${failure.file} › ${failure.title}`;
      const onMain = mainFailures.get(testKey(failure));
      if (onMain === undefined) {
        findings.push({ check, ok: false, why: 'passes on main' });
        continue;
      }
      findings.push(
        ...failure.steps.map((step) =>
          judgeStep(`${check} › ${step}`, step, failure, onMain, context),
        ),
        ...failure.errors.map((error) =>
          judgeLooseError(`${check} › ${error}`, error, failure, onMain, context.changed),
        ),
      );
    }
  }
  return findings;
}

/** The pull request's failing unit tests against main's. */
function judgeUnit(pr: RunReport, main: RunReport, changed: readonly ChangedFile[]): Finding[] {
  const coverage = pr.jobs.find((j) => j.name === 'coverage');
  if (
    coverage === undefined ||
    coverage.status !== 'completed' ||
    coverage.conclusion === 'skipped'
  )
    return [
      {
        check: 'unit',
        ok: false,
        why: 'the coverage job did not run, so the failed tests are unknown',
      },
    ];
  if (pr.unit.length === 0)
    return [
      {
        check: 'unit',
        ok: false,
        why: 'failed with no failed test listed (coverage floor or a broken step)',
      },
    ];
  return pr.unit.map((test): Finding => {
    const file = test.split(/\s+>\s+/)[0] ?? '';
    if (!main.unit.includes(test))
      return { check: `unit: ${test}`, ok: false, why: 'passes on main' };
    if (changed.some((f) => f.path.endsWith(file)))
      return { check: `unit: ${test}`, ok: false, why: 'the pull request changes this test file' };
    return { check: `unit: ${test}`, ok: true, why: 'fails on main too, untouched' };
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
  const findings: Finding[] = [];
  for (const job of failing.filter((j) => !isE2e(j.name) && !isUnit(j.name)))
    findings.push({
      check: job.name,
      ok: false,
      why: main.jobs.some((j) => j.name === job.name && isFailed(j))
        ? 'fails on main too, but it has no screens to compare: look by hand'
        : 'passes on main',
    });
  if (failing.some((j) => isUnit(j.name))) findings.push(...judgeUnit(pr, main, changed));
  if (failing.some((j) => isE2e(j.name)))
    findings.push(...judgeE2e({ pr, main, changed, screens, noise }));
  return findings;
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

// --- GitHub ---------------------------------------------------------------------------------

function ghText(path: string): string {
  const run = (flags: string[]) =>
    execFileSync('gh', ['api', ...flags, path], { encoding: 'utf8', maxBuffer: 1 << 28 });
  try {
    return run([]);
  } catch (error) {
    // Job logs hold colour codes: newer gh refuses to print them unless told it may (older gh
    // has no such flag, so it is only passed on that refusal).
    const stderr =
      typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : '';
    if (!stderr.includes('--allow-escape-sequences')) throw error;
    return run(['--allow-escape-sequences']);
  }
}

const gh = (path: string): unknown => JSON.parse(ghText(path));

interface Run {
  id: number;
  head_sha: string;
  html_url: string;
  conclusion: string | null;
  /** Empty once the pull request is merged, and for a fork's. */
  prNumbers: number[];
}

function wrongShape(what: string): never {
  throw new Error(`GitHub sent something that is not ${what}.`);
}

const isNumber = (value: unknown): value is number => typeof value === 'number';
const isText = (value: unknown): value is string => typeof value === 'string';
const isConclusion = (value: unknown): value is string | null => value === null || isText(value);

function toRun(value: unknown): Run {
  if (
    !has(value, 'id') ||
    !has(value, 'head_sha') ||
    !has(value, 'html_url') ||
    !has(value, 'conclusion') ||
    !has(value, 'pull_requests') ||
    !isNumber(value.id) ||
    !isText(value.head_sha) ||
    !isText(value.html_url) ||
    !isConclusion(value.conclusion) ||
    !Array.isArray(value.pull_requests)
  )
    return wrongShape('a workflow run');
  const prNumbers = value.pull_requests.flatMap((pr: unknown) =>
    has(pr, 'number') && isNumber(pr.number) ? [pr.number] : [],
  );
  const { id, head_sha, html_url, conclusion } = value;
  return { id, head_sha, html_url, conclusion, prNumbers };
}

function toWorkflowRun(value: unknown): WorkflowRun {
  if (
    !has(value, 'name') ||
    !has(value, 'status') ||
    !has(value, 'conclusion') ||
    !has(value, 'html_url') ||
    !isText(value.name) ||
    !isText(value.status) ||
    !isConclusion(value.conclusion) ||
    !isText(value.html_url)
  )
    return wrongShape('a workflow run');
  const { name, status, conclusion, html_url } = value;
  return { name, status, conclusion, html_url };
}

function toJob(value: unknown): Job {
  if (
    !has(value, 'id') ||
    !has(value, 'name') ||
    !has(value, 'status') ||
    !has(value, 'conclusion') ||
    !isNumber(value.id) ||
    !isText(value.name) ||
    !isText(value.status) ||
    !isConclusion(value.conclusion)
  )
    return wrongShape('a job');
  return { id: value.id, name: value.name, status: value.status, conclusion: value.conclusion };
}

function toChangedFile(value: unknown): ChangedFile {
  if (!has(value, 'filename') || !isText(value.filename)) return wrongShape('a changed file');
  const patch = has(value, 'patch') && isText(value.patch) ? { patch: value.patch } : {};
  return { path: value.filename, ...patch };
}

/** The list under `key` of a GitHub answer, each item read by `read`. */
function listOf<T>(value: unknown, key: string, read: (item: unknown) => T): T[] {
  const list: unknown = key === '' ? value : has(value, key) ? value[key] : undefined;
  return Array.isArray(list) ? list.map((item: unknown) => read(item)) : wrongShape(`a list`);
}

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
      Object.assign(out.scores, scoresIn(log));
    }
    if (job.name === 'coverage') out.unit = unitFailuresFromLog(log);
  }
  return out;
}

/** Every workflow's latest run on the commit, by workflow name (a re-run replaces a run). */
function otherRuns(repo: string, headSha: string): WorkflowRun[] {
  const runs = listOf(
    gh(`repos/${repo}/actions/runs?head_sha=${headSha}&event=pull_request&per_page=100`),
    'workflow_runs',
    toWorkflowRun,
  );
  const latest = new Map<string, WorkflowRun>();
  // GitHub lists the newest run first.
  for (const run of runs) if (!latest.has(run.name)) latest.set(run.name, run);
  return [...latest.values()];
}

function jobsOf(repo: string, runId: number): Job[] {
  return listOf(gh(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`), 'jobs', toJob);
}

function changedFiles(repo: string, pr: number): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (let page = 1; ; page++) {
    const batch = listOf(
      gh(`repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`),
      '',
      toChangedFile,
    );
    files.push(...batch);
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
    run = toRun(gh(`repos/${repo}/actions/runs/${runId}`));
  } else {
    const pull = gh(`repos/${repo}/pulls/${given ?? wrongShape('a pull request: pass --pr')}`);
    const head = has(pull, 'head') && has(pull.head, 'sha') ? pull.head.sha : undefined;
    if (!isText(head)) return wrongShape('a pull request');
    const runs = listOf(
      gh(
        `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=5`,
      ),
      'workflow_runs',
      toRun,
    );
    run = runs[0] ?? wrongShape(`a CI run of ${head} (none yet)`);
  }
  const number = given === undefined ? run.prNumbers[0] : Number(given);
  if (number === undefined || Number.isNaN(number))
    throw new Error('Pass --pr <number>: the run names no pull request.');
  return { run, number };
}

/** main's latest CI run that finished, green or red: nightly or started by hand. */
function mainRun(repo: string): Run {
  const runs = listOf(
    gh(`repos/${repo}/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=20`),
    'workflow_runs',
    toRun,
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
