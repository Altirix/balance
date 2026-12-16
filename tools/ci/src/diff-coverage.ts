/*
 * Coverage of the lines that a pull request adds or changes. Prints a Markdown report for the
 * step summary and exits 1 when the share of covered changed lines is under the floor in
 * diff-coverage.config.json (docs/developer-guide.md, 10.1).
 * Usage: tsx src/diff-coverage.ts <repo>/coverage/lcov.info <base commit>
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

interface DiffCoverageConfig {
  minPercent: number;
  maxListedRanges: number;
}

/** Hit count of each instrumented line, by file path relative to the repository root. */
export type LineHits = Map<string, Map<number, number>>;

/** Reads the `SF` and `DA` records of an lcov file. Paths become relative to `root`. */
export function parseLcov(text: string, root: string): LineHits {
  const out: LineHits = new Map();
  let lines: Map<number, number> | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      const file = path
        .relative(root, path.resolve(root, line.slice(3)))
        .split(path.sep)
        .join('/');
      lines = out.get(file) ?? new Map();
      out.set(file, lines);
    } else if (line.startsWith('DA:') && lines !== null) {
      const [at, hits] = line.slice(3).split(',');
      const n = Number(at);
      lines.set(n, Math.max(lines.get(n) ?? 0, Number(hits)));
    } else if (line === 'end_of_record') {
      lines = null;
    }
  }
  return out;
}

/** The added or changed lines of each file in a `git diff --unified=0` output. */
export function parseDiff(text: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let added: Set<number> | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4);
      added = target === '/dev/null' ? null : new Set();
      if (added !== null) out.set(target.replace(/^b\//, ''), added);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk === null || added === null) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let n = start; n < start + count; n++) added.add(n);
  }
  return out;
}

export interface FileResult {
  file: string;
  covered: number;
  total: number;
  /** Uncovered changed lines, as ranges such as `12-15` or `40`. */
  missed: string[];
}

/** Joins sorted line numbers into ranges. */
export function ranges(lines: readonly number[]): string[] {
  const out: string[] = [];
  let start: number | undefined;
  let prev: number | undefined;
  for (const n of [...lines, Number.NaN]) {
    if (prev !== undefined && n === prev + 1) {
      prev = n;
      continue;
    }
    if (start !== undefined && prev !== undefined)
      out.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = n;
    prev = n;
  }
  return out;
}

/** Covered and uncovered changed lines of each changed file that the tests instrument. */
export function diffCoverage(hits: LineHits, changed: Map<string, Set<number>>): FileResult[] {
  const out: FileResult[] = [];
  for (const [file, lines] of changed) {
    const fileHits = hits.get(file);
    if (fileHits === undefined) continue;
    const counted = [...lines].filter((n) => fileHits.has(n)).sort((a, b) => a - b);
    if (counted.length === 0) continue;
    const missed = counted.filter((n) => (fileHits.get(n) ?? 0) === 0);
    out.push({
      file,
      covered: counted.length - missed.length,
      total: counted.length,
      missed: ranges(missed),
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** The Markdown report and whether it passes the floor. */
export function diffCoverageReport(
  results: readonly FileResult[],
  config: DiffCoverageConfig,
): { markdown: string; ok: boolean } {
  const total = results.reduce((n, r) => n + r.total, 0);
  const covered = results.reduce((n, r) => n + r.covered, 0);
  if (total === 0)
    return { markdown: '### Changed-line coverage\n\nNo changed code lines.\n', ok: true };
  const percent = (covered / total) * 100;
  const ok = percent >= config.minPercent;
  const lines = [
    '### Changed-line coverage',
    '',
    `${covered} of ${total} changed code lines covered: **${percent.toFixed(1)}%** (floor ${config.minPercent}%).`,
  ];
  const missed = results.filter((r) => r.missed.length > 0);
  if (missed.length > 0) {
    lines.push('', '| File | Covered | Uncovered lines |', '|---|---|---|');
    let listed = 0;
    for (const r of missed) {
      const shown = r.missed.slice(0, Math.max(0, config.maxListedRanges - listed));
      listed += shown.length;
      const more = r.missed.length - shown.length;
      const text = shown.join(', ') + (more > 0 ? ` and ${more} more` : '');
      lines.push(`| ${r.file} | ${r.covered}/${r.total} | ${text} |`);
    }
  }
  return { markdown: `${lines.join('\n')}\n`, ok };
}

/** The repository root, and the lines changed since `base` (in `paths` only, when given). */
export function changedSince(
  base: string,
  ...paths: string[]
): { root: string; changed: Map<string, Set<number>> } {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const diff = execFileSync(
    'git',
    ['diff', '--unified=0', '--no-color', `${base}...HEAD`, '--', ...paths],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return { root, changed: parseDiff(diff) };
}

function main(): void {
  const [lcovPath, base] = process.argv.slice(2);
  if (lcovPath === undefined || base === undefined) {
    console.error('usage: tsx src/diff-coverage.ts <lcov.info> <base commit>');
    process.exit(2);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const config = JSON.parse(
    readFileSync(path.join(here, '..', 'diff-coverage.config.json'), 'utf8'),
  ) as DiffCoverageConfig;
  const { root, changed } = changedSince(base);
  const hits = parseLcov(readFileSync(lcovPath, 'utf8'), root);
  const { markdown, ok } = diffCoverageReport(diffCoverage(hits, changed), config);
  process.stdout.write(markdown);
  process.exitCode = ok ? 0 : 1;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
