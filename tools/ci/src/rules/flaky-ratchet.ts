/**
 * The known-flaky list (tools/ci/known-flaky.json) may only shrink: a test that passes only on a
 * retry fails CI unless it is listed (src/flaky-reporter.ts), so adding one would hide it.
 * Run: pnpm rules:check flaky
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KNOWN_FLAKY_FILE, knownFlakyOf } from '../flaky-reporter';
import { newReport, showAt, type Base, type Git, type Report } from './shared';

export function flakyRatchet(git: Git, base: Base): Report {
  const report = newReport('Known flaky tests (only shrink)');
  const file = resolve(git.root, KNOWN_FLAKY_FILE);
  const now = existsSync(file) ? knownFlakyOf(readFileSync(file, 'utf8')) : [];
  report.lines.push(`Known flaky tests now: ${now.length}.`);
  if (base.kind === 'baseline') {
    report.warnings.push(`No base commit: the list was not compared. ${base.why}`);
    return report;
  }
  const text = showAt(git, base.sha, KNOWN_FLAKY_FILE);
  const before = new Set(text === null ? [] : knownFlakyOf(text));
  report.lines.push(`On ${base.label} (${base.sha.slice(0, 9)}): ${before.size}.`);
  const added = now.filter((id) => !before.has(id));
  if (added.length > 0) {
    report.errors.push(
      `${KNOWN_FLAKY_FILE} gained ${added.length} test(s):${added.map((id) => `\n    ${id}`).join('')}\n  ` +
        'Fix the flaky test instead (docs/guide/developer-guide.md, section 10.5); the list only shrinks.',
    );
  }
  return report;
}
