/*
 * Prints the unit test coverage by package as a Markdown table, from `coverage/coverage-summary.json`
 * (written by `pnpm test:coverage`). CI appends it to the step summary.
 * Usage: tsx src/coverage-summary.ts <repo>/coverage/coverage-summary.json
 * Package names are relative to the folder above `coverage`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

interface Counts {
  total: number;
  covered: number;
}
type FileSummary = Record<'lines' | 'statements' | 'functions' | 'branches', Counts>;

/** `apps/web`, `packages/core`, ... from a file path. */
export function packageOf(file: string, root: string): string {
  return path.relative(root, file).split(path.sep).slice(0, 2).join('/');
}

const pct = (c: Counts) => (c.total === 0 ? '100.0' : ((c.covered / c.total) * 100).toFixed(1));

/** The Markdown table: one row a package, then the total. */
export function coverageMarkdown(summary: Record<string, FileSummary>, root: string): string {
  const byPackage = new Map<string, FileSummary>();
  for (const [file, counts] of Object.entries(summary)) {
    if (file === 'total') continue;
    const key = packageOf(file, root);
    const sum = byPackage.get(key) ?? {
      lines: { total: 0, covered: 0 },
      statements: { total: 0, covered: 0 },
      functions: { total: 0, covered: 0 },
      branches: { total: 0, covered: 0 },
    };
    for (const kind of ['lines', 'statements', 'functions', 'branches'] as const) {
      sum[kind].total += counts[kind].total;
      sum[kind].covered += counts[kind].covered;
    }
    byPackage.set(key, sum);
  }
  const row = (name: string, s: FileSummary) =>
    `| ${name} | ${pct(s.lines)}% | ${pct(s.branches)}% | ${pct(s.functions)}% | ${s.lines.total - s.lines.covered} |`;
  const rows = [...byPackage.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, s]) => row(k, s));
  const total = summary.total;
  return [
    '### Unit test coverage',
    '',
    '| Package | Lines | Branches | Functions | Lines not run |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    ...(total ? [row('**Total**', total)] : []),
    '',
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = path.resolve(process.argv[2] ?? 'coverage/coverage-summary.json');
  const summary = JSON.parse(readFileSync(file, 'utf8')) as Record<string, FileSummary>;
  process.stdout.write(coverageMarkdown(summary, path.dirname(path.dirname(file))));
}
