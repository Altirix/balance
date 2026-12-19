/**
 * Rule 2 of 0.6: fix at the shared cause. The clones jscpd finds (.jscpd.json) and their
 * duplicated lines may only go down compared with the base. The base tree is read from git and
 * scanned with today's .jscpd.json, so a config change moves both sides alike.
 * Run: pnpm duplication:ratchet
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../config';
import {
  checkAgainstBaseline,
  isRecord,
  newReport,
  parseJson,
  type Base,
  type Baseline,
  type Git,
  type Report,
} from './shared';

export const JSCPD_CONFIG = '.jscpd.json';

/** What jscpd reads of a base commit (the pattern of .jscpd.json sits inside these). */
const SOURCE_TREE = /^(?:apps|packages|tools)\/[^/]+\/src\//;

export interface Clone {
  first: string;
  second: string;
  /** `file:start-end` of both copies, for the message. */
  where: string;
}

export interface Duplication {
  clones: number;
  duplicatedLines: number;
  list: Clone[];
}

function fileOf(value: unknown): { name: string; start: number; end: number } {
  if (!isRecord(value) || typeof value.name !== 'string') throw new Error('jscpd: bad clone');
  return {
    name: value.name,
    start: typeof value.start === 'number' ? value.start : 0,
    end: typeof value.end === 'number' ? value.end : 0,
  };
}

/** Reads jscpd's JSON report (`jscpd-report.json`). */
export function parseJscpdReport(json: unknown): Duplication {
  if (!isRecord(json) || !isRecord(json.statistics) || !isRecord(json.statistics.total)) {
    throw new Error('jscpd: the report has no statistics.total');
  }
  const totals = json.statistics.total;
  const duplicates = Array.isArray(json.duplicates) ? json.duplicates : [];
  const list = duplicates.map((entry: unknown): Clone => {
    if (!isRecord(entry)) throw new Error('jscpd: bad clone');
    const a = fileOf(entry.firstFile);
    const b = fileOf(entry.secondFile);
    return {
      first: a.name,
      second: b.name,
      where: `${a.name}:${a.start}-${a.end} and ${b.name}:${b.start}-${b.end}`,
    };
  });
  return {
    clones: typeof totals.clones === 'number' ? totals.clones : list.length,
    duplicatedLines: typeof totals.duplicatedLines === 'number' ? totals.duplicatedLines : 0,
    list,
  };
}

/**
 * Clones now whose pair of files has more clones than on the base: the ones a change added.
 * Matched by file pair, not by line, so code that only moved within a file is not new.
 */
export function newClones(before: Clone[], after: Clone[]): Clone[] {
  const left = new Map<string, number>();
  const pair = (c: Clone) => [c.first, c.second].sort().join('\n');
  for (const clone of before) left.set(pair(clone), (left.get(pair(clone)) ?? 0) + 1);
  return after.filter((clone) => {
    const n = left.get(pair(clone)) ?? 0;
    if (n > 0) left.set(pair(clone), n - 1);
    return n === 0;
  });
}

/** Runs jscpd (the repository's own) on the tree at `dir` with the text of a `.jscpd.json`. */
export function scan(dir: string, configText: string): Duplication {
  const parsed = parseJson(configText);
  const config = isRecord(parsed) ? { ...parsed } : {};
  const paths = Array.isArray(config.path) ? config.path : ['.'];
  const work = mkdtempSync(join(tmpdir(), 'jscpd-'));
  try {
    const out = join(work, 'report');
    const file = join(work, 'jscpd.json');
    delete config.threshold;
    writeFileSync(
      file,
      JSON.stringify({
        ...config,
        path: paths.map((p) => resolve(dir, String(p))),
        reporters: ['json'],
        output: out,
        silent: true,
      }),
    );
    const run = spawnSync(resolve(REPO_ROOT, 'node_modules/.bin/jscpd'), ['--config', file], {
      cwd: dir,
      encoding: 'utf8',
    });
    if (run.status !== 0) throw new Error(`jscpd failed: ${run.stderr || run.stdout}`);
    return parseJscpdReport(parseJson(readFileSync(join(out, 'jscpd-report.json'), 'utf8')));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The source trees of a commit, written to a temporary folder (deleted by the caller). */
function checkoutSources(git: Git, sha: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'jscpd-base-'));
  const listed = git.run(['ls-tree', '-r', '--name-only', sha]);
  if (listed === null) throw new Error(`git ls-tree ${sha} failed`);
  const files = listed.split('\n').filter((file) => SOURCE_TREE.test(file));
  if (files.length === 0) return dir;
  const archive = spawnSync('git', ['archive', '--format=tar', sha, '--', ...files], {
    cwd: git.root,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (archive.status !== 0) throw new Error(`git archive ${sha} failed: ${String(archive.stderr)}`);
  const tar = spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout });
  if (tar.status !== 0) throw new Error('tar failed on the base sources');
  return dir;
}

const HOW_TO_FIX =
  'Move the shared code into one place (a shared component, feature hook or core function) and ' +
  'use it from both, so a fix lands once (rule 2). Then rerun: pnpm duplication:ratchet';

export function duplicationRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('Duplication ratchet (rule 2)');
  const configText = readFileSync(resolve(git.root, JSCPD_CONFIG), 'utf8');
  const now = scan(git.root, configText);
  report.lines.push(`Clones now: ${now.clones} (${now.duplicatedLines} duplicated lines).`);

  if (base.kind === 'commit') {
    const dir = checkoutSources(git, base.sha);
    try {
      const before = scan(dir, configText);
      report.lines.push(
        `On ${base.label} (${base.sha.slice(0, 9)}): ${before.clones} clones (${before.duplicatedLines} lines).`,
      );
      if (now.clones > before.clones || now.duplicatedLines > before.duplicatedLines) {
        const added = newClones(before.list, now.list).map((c) => `\n    ${c.where}`);
        report.errors.push(
          `Duplication rose: ${before.clones} -> ${now.clones} clones, ` +
            `${before.duplicatedLines} -> ${now.duplicatedLines} duplicated lines.` +
            `${added.join('')}\n  ${HOW_TO_FIX}`,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    report.warnings.push(`No base commit: compared with the baseline file. ${base.why}`);
  }

  const enforce = base.kind === 'baseline';
  checkAgainstBaseline(
    report,
    'jscpd clones',
    now.clones,
    baseline.duplication.clones,
    enforce,
    HOW_TO_FIX,
  );
  checkAgainstBaseline(
    report,
    'jscpd duplicated lines',
    now.duplicatedLines,
    baseline.duplication.duplicatedLines,
    enforce,
    HOW_TO_FIX,
  );
  return report;
}
