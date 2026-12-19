/**
 * Rule 1 of 0.6: no new lint suppressions. Per rule, the entries of eslint-suppressions.json plus
 * the inline `eslint-disable` comments of the source and test trees may only go down compared
 * with the base. Run: pnpm lint:ratchet
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import {
  checkAgainstBaseline,
  isRecord,
  newReport,
  parseJson,
  showAt,
  type Base,
  type Baseline,
  type Git,
  type Report,
} from './shared';

const SUPPRESSIONS_FILE = 'eslint-suppressions.json';

/** The trees whose inline disables count. Test fixtures are input data, not code. */
const INLINE_PATHSPECS = [
  ':(glob)apps/*/src/**',
  ':(glob)apps/*/test/**',
  ':(glob)packages/*/src/**',
  ':(glob)packages/*/test/**',
  ':(glob)tools/*/src/**',
  ':(glob)tools/*/test/**',
  ':(glob)tests/**',
  ':(exclude,glob)**/fixtures/**',
  ':(exclude,glob)**/node_modules/**',
];

const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** The rule a disable of every rule counts under. */
export const ALL_RULES = '(every rule)';

/** Counts by rule, then by file. */
export type Counts = Map<string, Map<string, number>>;

function add(counts: Counts, rule: string, file: string, n: number): void {
  const byFile = counts.get(rule) ?? new Map<string, number>();
  byFile.set(file, (byFile.get(file) ?? 0) + n);
  counts.set(rule, byFile);
}

function total(counts: Counts, rule: string): number {
  let sum = 0;
  for (const n of counts.get(rule)?.values() ?? []) sum += n;
  return sum;
}

/** The suppressed hits of eslint-suppressions.json: `{ file: { rule: { count } } }`. */
export function countSuppressions(json: unknown, into: Counts = new Map()): Counts {
  if (!isRecord(json)) throw new Error(`${SUPPRESSIONS_FILE} is not an object of files`);
  for (const [file, rules] of Object.entries(json)) {
    if (!isRecord(rules)) continue;
    for (const [rule, entry] of Object.entries(rules)) {
      const count = isRecord(entry) ? entry.count : undefined;
      if (typeof count === 'number') add(into, rule, file, count);
    }
  }
  return into;
}

const DIRECTIVE = /^eslint-disable(?:-next-line|-line)?(?:\s|$)/;

/** The rules a comment's directive disables, or none when the comment is no directive. */
export function rulesOfComment(body: string): string[] {
  const text = body.trim();
  if (!DIRECTIVE.test(text)) return [];
  const list = text
    .replace(/^eslint-disable(?:-next-line|-line)?/, '')
    .split(/\s-{2,}\s/)[0]
    ?.trim();
  if (list === undefined || list === '') return [ALL_RULES];
  return list
    .split(',')
    .map((rule) => rule.trim())
    .filter((rule) => rule !== '');
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function isJsDoc(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

/**
 * The rules each inline disable comment of a file names, one entry per rule per comment.
 * Comments are found by the TypeScript parser, so a directive inside a string does not count.
 */
export function inlineDisables(file: string, text: string): string[] {
  if (!text.includes('eslint-disable')) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const seen = new Set<number>();
  const rules: string[] = [];
  const visitComments = (pos: number): void => {
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, pos) ?? []),
    ];
    for (const range of ranges) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const raw = text.slice(range.pos, range.end);
      const body =
        range.kind === ts.SyntaxKind.SingleLineCommentTrivia ? raw.slice(2) : raw.slice(2, -2);
      rules.push(...rulesOfComment(body));
    }
  };
  const walk = (node: ts.Node): void => {
    // A JSDoc comment is one comment: its own nodes start inside it.
    const children = node.getChildren(source).filter((child) => !isJsDoc(child));
    if (children.length === 0) visitComments(node.pos);
    for (const child of children) walk(child);
  };
  walk(source);
  visitComments(source.endOfFileToken.pos);
  return rules;
}

/** Counts the inline disables of the given files into `into`. */
export function countInline(
  files: Iterable<{ path: string; text: string }>,
  into: Counts = new Map(),
): Counts {
  for (const { path, text } of files) {
    for (const rule of inlineDisables(path, text)) add(into, rule, path, 1);
  }
  return into;
}

/** The files of the trees that mention a disable, in the working tree or at a commit. */
function filesWithDisables(git: Git, sha: string | null): { path: string; text: string }[] {
  // The working tree: tracked files and new ones that are not ignored.
  const where =
    sha === null ? ['--untracked', '-e', 'eslint-disable'] : ['-e', 'eslint-disable', sha];
  const args = ['grep', '-l', '-I', '--fixed-strings', ...where];
  // git grep exits 1 when nothing matches, and 128 on an error such as an unknown commit.
  const out = git.run([...args, '--', ...INLINE_PATHSPECS], [0, 1]);
  if (out === null) throw new Error(`git grep failed on ${sha ?? 'the working tree'}`);
  return out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (sha !== null && line.startsWith(`${sha}:`) ? line.slice(sha.length + 1) : line))
    .filter((path) => CODE_FILE.test(path))
    .map((path) => ({
      path,
      text:
        sha === null
          ? readFileSync(resolve(git.root, path), 'utf8')
          : (showAt(git, sha, path) ?? ''),
    }));
}

/** Suppressions plus inline disables, in the working tree (`sha` null) or at a commit. */
function countLint(git: Git, sha: string | null): Counts {
  const text =
    sha === null
      ? readFileSync(resolve(git.root, SUPPRESSIONS_FILE), 'utf8')
      : showAt(git, sha, SUPPRESSIONS_FILE);
  const counts: Counts =
    text === null ? new Map<string, Map<string, number>>() : countSuppressions(parseJson(text));
  return countInline(filesWithDisables(git, sha), counts);
}

export interface RuleChange {
  rule: string;
  before: number;
  after: number;
  /** Files where the rule's count rose, with the counts before and after. */
  files: { file: string; before: number; after: number }[];
}

/** Per rule, what rose and what went down between two counts. */
export function compareCounts(
  before: Counts,
  after: Counts,
): { increases: RuleChange[]; decreases: RuleChange[] } {
  const rules = [...new Set([...before.keys(), ...after.keys()])].sort();
  const increases: RuleChange[] = [];
  const decreases: RuleChange[] = [];
  for (const rule of rules) {
    const was = total(before, rule);
    const now = total(after, rule);
    if (now === was) continue;
    const beforeFiles = before.get(rule) ?? new Map<string, number>();
    const files = [...(after.get(rule) ?? new Map<string, number>())]
      .filter(([file, n]) => n > (beforeFiles.get(file) ?? 0))
      .map(([file, n]) => ({ file, before: beforeFiles.get(file) ?? 0, after: n }))
      .sort((a, b) => a.file.localeCompare(b.file));
    (now > was ? increases : decreases).push({ rule, before: was, after: now, files });
  }
  return { increases, decreases };
}

function totals(counts: Counts): Record<string, number> {
  return Object.fromEntries([...counts.keys()].sort().map((rule) => [rule, total(counts, rule)]));
}

const HOW_TO_FIX =
  'Fix the code so the rule passes. Never add to eslint-suppressions.json (no --suppress-all or ' +
  '--suppress-rule), and do not swap a suppression for an inline disable: both count. An inline ' +
  'disable is only for a real exception, with a reason after `--`, and it still needs a ' +
  'suppression of the same rule removed elsewhere. The suppressed hits of a file are its entries in ' +
  'eslint-suppressions.json';

function grandTotal(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

export function lintRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('Lint ratchet (rule 1)');
  const now = countLint(git, null);
  const nowTotals = totals(now);
  report.lines.push(`Suppressions plus inline disables now: ${grandTotal(nowTotals)}.`);

  if (base.kind === 'commit') {
    const before = countLint(git, base.sha);
    const { increases, decreases } = compareCounts(before, now);
    report.lines.push(
      `Compared with ${base.label} (${base.sha.slice(0, 9)}): ${grandTotal(totals(before))}.`,
    );
    for (const change of decreases) {
      report.lines.push(`  down: ${change.rule} ${change.before} -> ${change.after}`);
    }
    for (const change of increases) {
      const where = change.files.map((f) => `\n    ${f.file}: ${f.before} -> ${f.after}`).join('');
      report.errors.push(
        `${change.rule} rose from ${change.before} to ${change.after}.${where}\n  ${HOW_TO_FIX}`,
      );
    }
  } else {
    report.warnings.push(`No base commit: compared with the baseline file. ${base.why}`);
  }

  const enforce = base.kind === 'baseline';
  const rules = [...new Set([...Object.keys(baseline.lint), ...Object.keys(nowTotals)])].sort();
  for (const rule of rules) {
    const was = baseline.lint[rule] ?? 0;
    checkAgainstBaseline(report, `lint ${rule}`, nowTotals[rule] ?? 0, was, enforce, HOW_TO_FIX);
  }
  return report;
}

/** The current per-rule totals, for `pnpm rules:baseline`. */
export function lintTotals(git: Git): Record<string, number> {
  return totals(countLint(git, null));
}
