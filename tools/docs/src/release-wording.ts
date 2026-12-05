/**
 * Release wording lint (M5-14). Pure text checks on Markdown, no I/O.
 *
 * Two kinds of rule, both read from docs-lint.config.json:
 * - banned: a claim the product cannot back up (for example "end-to-end encrypted"). A line passes
 *   when it also matches the rule's `unless` pattern, which is how the honest limits are written
 *   ("no end-to-end encryption").
 * - required: a statement that a file must keep (the privacy statement in 07 Privacy).
 * Fenced code blocks are skipped. Tables and headings are checked, because the promises sit there.
 */
import { extractFencedBlocks } from './extract';

/** A wording that must not appear. */
export interface BannedRule {
  id: string;
  /** Regular expression source, matched case-insensitively against one line. */
  pattern: string;
  /** A line that also matches this is allowed. Regular expression source, case-insensitive. */
  unless?: string;
  reason: string;
}

/** A statement that a file must hold. */
export interface RequiredRule {
  id: string;
  /** Path relative to the repository root. */
  file: string;
  /** Regular expression source, matched case-insensitively against the whole text. */
  pattern: string;
  reason: string;
}

/** Settings of the release wording lint. */
export interface ReleaseWordingConfig {
  banned: BannedRule[];
  required: RequiredRule[];
}

/** One failure of the release wording lint. */
export interface WordingIssue {
  kind: 'banned-wording' | 'missing-statement';
  id: string;
  /** 1-based line number, or 0 for a missing statement. */
  line: number;
  message: string;
}

/** Banned wording on every line that is outside a fenced code block. */
export function findBannedWording(markdown: string, rules: BannedRule[]): WordingIssue[] {
  const lines = markdown.split(/\r?\n/);
  const skip = new Set<number>();
  for (const block of extractFencedBlocks(markdown)) {
    for (let n = block.startLine; n <= block.endLine; n++) skip.add(n);
  }
  const compiled = rules.map((r) => ({
    rule: r,
    pattern: new RegExp(r.pattern, 'i'),
    unless: r.unless === undefined ? null : new RegExp(r.unless, 'i'),
  }));
  const issues: WordingIssue[] = [];
  lines.forEach((text, i) => {
    const line = i + 1;
    if (skip.has(line)) return;
    for (const { rule, pattern, unless } of compiled) {
      if (!pattern.test(text)) continue;
      if (unless !== null && unless.test(text)) continue;
      issues.push({
        kind: 'banned-wording',
        id: rule.id,
        line,
        message: `${rule.id}: ${rule.reason}`,
      });
    }
  });
  return issues;
}

/** Required statements that `markdown` (the text of `file`) does not hold. */
export function findMissingStatements(
  markdown: string,
  file: string,
  rules: RequiredRule[],
): WordingIssue[] {
  const issues: WordingIssue[] = [];
  for (const rule of rules) {
    if (rule.file !== file) continue;
    if (!new RegExp(rule.pattern, 'i').test(markdown)) {
      issues.push({
        kind: 'missing-statement',
        id: rule.id,
        line: 0,
        message: `${rule.id}: ${rule.reason}`,
      });
    }
  }
  return issues;
}

/** Both checks for one file. */
export function checkReleaseWording(
  markdown: string,
  file: string,
  config: ReleaseWordingConfig,
): WordingIssue[] {
  return [
    ...findBannedWording(markdown, config.banned),
    ...findMissingStatements(markdown, file, config.required),
  ];
}
