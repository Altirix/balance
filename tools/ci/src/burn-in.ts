/*
 * Burn-in of new tests (pull request CI): runs the test files a change adds or edits again and
 * again, in a new order each time, with no retry and with more workers than cores, as on a busy
 * machine. CI's one run with retries lets a flaky test in whenever it happens to pass that day;
 * after that it fails other people's pull requests.
 *
 * It stops after ROUNDS rounds, or when BUDGET_SECONDS are used: a change of a few files gets
 * every round, a sweep over many files gets one or two.
 * Usage: tsx src/burn-in.ts [<base ref>]   (default: the merge base with origin/main)
 */
import { spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import process from 'node:process';
import { REPO_ROOT, runIfMain } from './config';

const ROUNDS = 10;
const BUDGET_SECONDS = 180;
/** Most files in a round: new files first. */
const MAX_FILES = 40;

const UNIT_TEST = /^(?!tests\/e2e\/).+\.test\.tsx?$/;

/** The unit test files of `git diff --name-status` output, the added ones first. */
export function changedTests(nameStatus: string): string[] {
  const files = nameStatus
    .split('\n')
    .map((line) => line.split('\t'))
    .flatMap(([status = '', ...paths]) => {
      const file = paths.at(-1) ?? '';
      return status !== '' && !status.startsWith('D') && UNIT_TEST.test(file)
        ? [{ file, added: status.startsWith('A') }]
        : [];
    });
  return [...files.filter((f) => f.added), ...files.filter((f) => !f.added)].map((f) => f.file);
}

/** Runs rounds until one fails, `rounds` are done, or the next would likely pass the budget. */
export function burnIn(
  runRound: (round: number) => boolean,
  options: { rounds: number; budgetSeconds: number; now: () => number },
): { passed: number; failed: boolean } {
  const start = options.now();
  let longest = 0;
  for (let round = 1; round <= options.rounds; round++) {
    const began = options.now();
    if (!runRound(round)) return { passed: round - 1, failed: true };
    longest = Math.max(longest, options.now() - began);
    if (options.now() - start + longest > options.budgetSeconds * 1000)
      return { passed: round, failed: false };
  }
  return { passed: options.rounds, failed: false };
}

function main(base = 'origin/main'): void {
  const diff = spawnSync('git', ['diff', '--name-status', '--merge-base', base], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  if (diff.status !== 0) throw new Error(`git diff failed: ${diff.stderr}`);
  const all = changedTests(diff.stdout);
  const files = all.slice(0, MAX_FILES);
  if (files.length === 0) {
    console.log('No unit test file changed.');
    return;
  }
  if (all.length > files.length)
    console.log(`${all.length} test files changed; the first ${files.length} run.`);
  const workers = `--maxWorkers=${availableParallelism() * 2}`;
  const { passed, failed } = burnIn(
    (round) => {
      const order = ['--sequence.shuffle', `--sequence.seed=${round}`];
      const args = ['vitest', 'run', '--retry=0', '--reporter=dot', workers, ...order, ...files];
      return spawnSync('pnpm', args, { cwd: REPO_ROOT, stdio: 'inherit' }).status === 0;
    },
    { rounds: ROUNDS, budgetSeconds: BUDGET_SECONDS, now: Date.now },
  );
  if (failed) {
    console.error(
      `A new or changed test failed in round ${passed + 1} after ${passed} good rounds. It is ` +
        'flaky, or leans on the order of its file: fix it before it merges.',
    );
    process.exitCode = 1;
  } else console.log(`${files.length} test files passed ${passed} rounds.`);
}

runIfMain(import.meta.url, () => main(process.argv[2]));
