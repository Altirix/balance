/**
 * Rule 4 of 0.6: screens only display things. `pnpm depcruise` fails a screen or shared component
 * that loads the data layer (.dependency-cruiser.mjs, `screens-no-data-layer`), except the hits
 * from before the rule, listed in tools/ci/depcruise-known-violations.json. This check keeps that
 * list from growing: it may only shrink compared with the base. Run: pnpm boundary:ratchet
 */
import { existsSync, readFileSync } from 'node:fs';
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

export const KNOWN_VIOLATIONS_FILE = 'tools/ci/depcruise-known-violations.json';

/** `from -> to (rule)` of each entry of a known-violations text. */
export function knownViolationsOf(text: string): string[] {
  const json = parseJson(text);
  if (!Array.isArray(json)) throw new Error(`${KNOWN_VIOLATIONS_FILE} is not a list`);
  return json.map((entry: unknown) => {
    if (!isRecord(entry)) return String(entry);
    const rule = isRecord(entry.rule) ? String(entry.rule.name) : '?';
    return `${String(entry.from)} -> ${String(entry.to)} (${rule})`;
  });
}

const HOW_TO_FIX =
  `Never add to ${KNOWN_VIOLATIONS_FILE}. Move the data access into a hook or function in the ` +
  'owning features/<domain>/ and import that from the screen. The list is only rewritten to ' +
  'drop fixed entries: pnpm depcruise:baseline';

export function boundaryRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('Screen boundary ratchet (rule 4)');
  const path = resolve(git.root, KNOWN_VIOLATIONS_FILE);
  const now = existsSync(path) ? knownViolationsOf(readFileSync(path, 'utf8')) : [];
  report.lines.push(`Known boundary violations listed now: ${now.length}.`);

  if (base.kind === 'commit') {
    const text = showAt(git, base.sha, KNOWN_VIOLATIONS_FILE);
    if (text === null) {
      report.lines.push(`${base.label} has no list yet: nothing to compare.`);
    } else {
      const before = knownViolationsOf(text);
      report.lines.push(`On ${base.label} (${base.sha.slice(0, 9)}): ${before.length}.`);
      const known = new Set(before);
      const added = now.filter((entry) => !known.has(entry));
      if (added.length > 0) {
        report.errors.push(
          `The list of known boundary violations gained ${added.length}:` +
            `${added.map((entry) => `\n    ${entry}`).join('')}\n  ${HOW_TO_FIX}`,
        );
      }
    }
  } else {
    report.warnings.push(`No base commit: compared with the baseline file. ${base.why}`);
  }
  checkAgainstBaseline(
    report,
    'known boundary violations',
    now.length,
    baseline.boundary,
    base.kind === 'baseline',
    HOW_TO_FIX,
  );
  report.lines.push('Stale entries (fixed since) are listed by pnpm depcruise as a warning.');
  return report;
}
