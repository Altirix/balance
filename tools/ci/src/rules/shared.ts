/**
 * What the 0.6 rule checks share (CONTRIBUTING.md, "The six rules"): the base they compare with,
 * the committed fallback baseline, and the report each one fills.
 *
 * A ratchet compares a count now with the same count on the base: the commit the change goes
 * onto. In CI that is the pull request's base (HEAD^1 of its merge commit, `--base HEAD^1`).
 * Locally it is the merge base with origin/main. When neither is in the checkout, the ratchets
 * compare with tools/ci/rules-baseline.json instead, and say so.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const BASELINE_FILE = 'tools/ci/rules-baseline.json';

/**
 * Runs git in one folder. `null` when git exits with a code outside `ok` (default: only 0), such
 * as an unknown ref or a missing file.
 */
export interface Git {
  readonly root: string;
  run(args: readonly string[], ok?: readonly number[]): string | null;
}

export function gitAt(root: string): Git {
  return {
    root,
    run(args, ok = [0]) {
      const result = spawnSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      });
      return result.status !== null && ok.includes(result.status) ? result.stdout : null;
    },
  };
}

/** What a ratchet compares with: a commit, or the committed baseline when there is none. */
export type Base =
  { kind: 'commit'; sha: string; label: string } | { kind: 'baseline'; why: string };

/**
 * The commit to compare with. `requested` (from `--base`) wins; else the merge base with
 * origin/main. A ref that is not in the checkout falls back to the baseline file, with the reason.
 */
export function resolveBase(git: Git, requested: string | undefined): Base {
  if (requested !== undefined) {
    const sha = git.run(['rev-parse', '--verify', '--quiet', `${requested}^{commit}`]);
    if (sha !== null) return { kind: 'commit', sha: sha.trim(), label: requested };
    return {
      kind: 'baseline',
      why: `${requested} is not in this checkout (in CI: fetch-depth 2 on the checkout step).`,
    };
  }
  const sha = git.run(['merge-base', 'HEAD', 'origin/main']);
  if (sha !== null)
    return { kind: 'commit', sha: sha.trim(), label: 'the merge base with origin/main' };
  return {
    kind: 'baseline',
    why: 'origin/main is not fetched here. Run `git fetch origin main` to compare with main.',
  };
}

/** A file's text at a commit, or `null` when the commit has no such file. */
export function showAt(git: Git, sha: string, path: string): string | null {
  return git.run(['show', `${sha}:${path}`]);
}

/** What one check found. Errors fail CI; warnings ask for a fix of stale bookkeeping only. */
export interface Report {
  readonly name: string;
  readonly lines: string[];
  readonly errors: string[];
  readonly warnings: string[];
}

export function newReport(name: string): Report {
  return { name, lines: [], errors: [], warnings: [] };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses JSON text into `unknown`, so each caller checks the shape it needs. */
export const parseJson = (text: string): unknown => JSON.parse(text);

/** tools/ci/rules-baseline.json: the counts to compare with when no base commit is at hand. */
export interface Baseline {
  lint: Record<string, number>;
  duplication: { clones: number; duplicatedLines: number };
  oneOffs: number;
  boundary: number;
}

const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const count = (value: unknown) => (typeof value === 'number' ? value : 0);

/** Reads the baseline. A missing file or key counts as 0: nothing may rise above it. */
export function readBaseline(root: string): Baseline {
  const path = resolve(root, BASELINE_FILE);
  const json = existsSync(path) ? parseJson(readFileSync(path, 'utf8')) : {};
  const lint = field(json, 'lint');
  const duplication = field(json, 'duplication');
  return {
    lint: Object.fromEntries(
      Object.entries(isRecord(lint) ? lint : {})
        .filter(([, n]) => typeof n === 'number')
        .map(([k, n]) => [k, count(n)]),
    ),
    duplication: {
      clones: count(field(duplication, 'clones')),
      duplicatedLines: count(field(duplication, 'duplicatedLines')),
    },
    oneOffs: count(field(json, 'oneOffs')),
    boundary: count(field(json, 'boundary')),
  };
}

export function writeBaseline(root: string, baseline: Baseline): void {
  const body = {
    $comment:
      'Fallback counts for the 0.6 ratchets (CONTRIBUTING.md), used only when the base commit is not in the checkout. Each may only go down. Lower them with `pnpm rules:baseline`; never raise them by hand.',
    ...baseline,
    lint: Object.fromEntries(Object.entries(baseline.lint).sort(([a], [b]) => a.localeCompare(b))),
  };
  writeFileSync(resolve(root, BASELINE_FILE), `${JSON.stringify(body, null, 2)}\n`);
}

/**
 * The ratchet of one number against the committed baseline. Over it fails (in fallback mode);
 * under it is stale bookkeeping, a warning that asks for the baseline to be lowered.
 */
export function checkAgainstBaseline(
  report: Report,
  what: string,
  now: number,
  baseline: number,
  enforce: boolean,
  fix: string,
): void {
  if (now > baseline && enforce) {
    report.errors.push(`${what}: ${now}, over the ${baseline} in ${BASELINE_FILE}.\n  ${fix}`);
  } else if (now < baseline) {
    report.warnings.push(
      `${BASELINE_FILE} is stale: ${what} is ${now}, the file says ${baseline}. Lower it: pnpm rules:baseline`,
    );
  }
}
