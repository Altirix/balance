/**
 * Rule 3 of 0.6: shared components only. The `oneOffs` of docs/design/parts.json (screen classes
 * that copy a shared part) may only go down compared with the base. A new UI pattern goes into
 * the parts first. (`pnpm style:check` finds an unlisted copy; this stops a listed one being added.)
 * Run: pnpm one-offs:ratchet
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

export const PARTS_FILE = 'docs/design/parts.json';

/** `file .class` of each one-off listed in a parts.json text. */
export function oneOffsOf(text: string): string[] {
  const json = parseJson(text);
  if (!isRecord(json) || !Array.isArray(json.oneOffs)) {
    throw new Error(`${PARTS_FILE} has no oneOffs list`);
  }
  return json.oneOffs.map((entry: unknown) =>
    isRecord(entry) ? `${String(entry.file)} .${String(entry.class)}` : String(entry),
  );
}

const HOW_TO_FIX =
  'Use the shared part named in docs/design/components.md instead of a screen copy. A pattern ' +
  'the parts lack goes into docs/design/parts.json `parts` first (as a part or a variant), ' +
  'never under `oneOffs`.';

export function oneOffsRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('One-offs ratchet (rule 3)');
  const now = oneOffsOf(readFileSync(resolve(git.root, PARTS_FILE), 'utf8'));
  report.lines.push(`One-offs in ${PARTS_FILE} now: ${now.length}.`);

  if (base.kind === 'commit') {
    const text = showAt(git, base.sha, PARTS_FILE);
    const before = text === null ? [] : oneOffsOf(text);
    report.lines.push(`On ${base.label} (${base.sha.slice(0, 9)}): ${before.length}.`);
    if (text !== null && now.length > before.length) {
      const known = new Set(before);
      const added = now.filter((key) => !known.has(key)).map((key) => `\n    ${key}`);
      report.errors.push(
        `One-offs rose from ${before.length} to ${now.length}.${added.join('')}\n  ${HOW_TO_FIX}`,
      );
    }
  } else {
    report.warnings.push(`No base commit: compared with the baseline file. ${base.why}`);
  }
  checkAgainstBaseline(
    report,
    'parts.json oneOffs',
    now.length,
    baseline.oneOffs,
    base.kind === 'baseline',
    HOW_TO_FIX,
  );
  return report;
}
