/**
 * The ratchets of hand-kept lists that may only shrink compared with the base (CONTRIBUTING.md,
 * "The six rules"): the one-offs of docs/design/parts.json (rule 3), the known boundary
 * violations (rule 4) and tools/ci/known-flaky.json (not one of the six).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KNOWN_FLAKY_FILE, knownFlakyOf } from '../flaky-reporter';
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
export const KNOWN_VIOLATIONS_FILE = 'tools/ci/depcruise-known-violations.json';

/** `file .class` of each one-off listed in a parts.json text. */
export function oneOffsOf(text: string): string[] {
  const json = parseJson(text);
  if (!isRecord(json) || !Array.isArray(json.oneOffs))
    throw new Error(`${PARTS_FILE} has no oneOffs list`);
  return json.oneOffs.map((entry: unknown) =>
    isRecord(entry) ? `${String(entry.file)} .${String(entry.class)}` : String(entry),
  );
}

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

const read = (git: Git, file: string, parse: (text: string) => string[]) => {
  const path = resolve(git.root, file);
  return existsSync(path) ? parse(readFileSync(path, 'utf8')) : [];
};
const onBase = (base: Base & { kind: 'commit' }, n: number) =>
  `On ${base.label} (${base.sha.slice(0, 9)}): ${n}.`;
const noBase = (report: Report, base: Base & { kind: 'baseline' }, what: string) =>
  report.warnings.push(`No base commit: ${what}. ${base.why}`);
const added = (before: Iterable<string>, now: string[]) => {
  const known = new Set(before);
  return now.filter((entry) => !known.has(entry));
};
const listed = (entries: string[]) => entries.map((entry) => `\n    ${entry}`).join('');

const ONE_OFFS_FIX =
  'Use the shared part named in docs/design/components.md instead of a screen copy. A pattern ' +
  'the parts lack goes into docs/design/parts.json `parts` first (as a part or a variant), ' +
  'never under `oneOffs`.';

/** Rule 3: a new UI pattern goes into the parts first, never onto the one-offs list. */
export function oneOffsRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('One-offs ratchet (rule 3)');
  const now = oneOffsOf(readFileSync(resolve(git.root, PARTS_FILE), 'utf8'));
  report.lines.push(`One-offs in ${PARTS_FILE} now: ${now.length}.`);
  if (base.kind === 'commit') {
    const text = showAt(git, base.sha, PARTS_FILE);
    const before = text === null ? [] : oneOffsOf(text);
    report.lines.push(onBase(base, before.length));
    if (text !== null && now.length > before.length)
      report.errors.push(
        `One-offs rose from ${before.length} to ${now.length}.${listed(added(before, now))}\n  ${ONE_OFFS_FIX}`,
      );
  } else noBase(report, base, 'compared with the baseline file');
  const enforce = base.kind === 'baseline';
  checkAgainstBaseline(
    report,
    'parts.json oneOffs',
    now.length,
    baseline.oneOffs,
    enforce,
    ONE_OFFS_FIX,
  );
  return report;
}

const BOUNDARY_FIX =
  `Never add to ${KNOWN_VIOLATIONS_FILE}. Move the data access into a hook or function in the ` +
  'owning features/<domain>/ and import that from the screen. The list is only rewritten to ' +
  'drop fixed entries: pnpm depcruise:baseline';

/** Rule 4: screens only display things; the breaches from before the rule may only go. */
export function boundaryRatchet(git: Git, base: Base, baseline: Baseline): Report {
  const report = newReport('Screen boundary ratchet (rule 4)');
  const now = read(git, KNOWN_VIOLATIONS_FILE, knownViolationsOf);
  report.lines.push(`Known boundary violations listed now: ${now.length}.`);
  if (base.kind === 'commit') {
    const text = showAt(git, base.sha, KNOWN_VIOLATIONS_FILE);
    if (text === null) report.lines.push(`${base.label} has no list yet: nothing to compare.`);
    else {
      const before = knownViolationsOf(text);
      report.lines.push(onBase(base, before.length));
      const gained = added(before, now);
      if (gained.length > 0)
        report.errors.push(
          `The list of known boundary violations gained ${gained.length}:${listed(gained)}\n  ${BOUNDARY_FIX}`,
        );
    }
  } else noBase(report, base, 'compared with the baseline file');
  const enforce = base.kind === 'baseline';
  checkAgainstBaseline(
    report,
    'known boundary violations',
    now.length,
    baseline.boundary,
    enforce,
    BOUNDARY_FIX,
  );
  report.lines.push('Stale entries (fixed since) are listed by pnpm depcruise as a warning.');
  return report;
}

/** A test that passes only on a retry fails CI unless listed, so adding one would hide it. */
export function flakyRatchet(git: Git, base: Base): Report {
  const report = newReport('Known flaky tests (only shrink)');
  const now = read(git, KNOWN_FLAKY_FILE, knownFlakyOf);
  report.lines.push(`Known flaky tests now: ${now.length}.`);
  if (base.kind === 'baseline') {
    noBase(report, base, 'the list was not compared');
    return report;
  }
  const text = showAt(git, base.sha, KNOWN_FLAKY_FILE);
  const before = new Set(text === null ? [] : knownFlakyOf(text));
  report.lines.push(onBase(base, before.size));
  const gained = added(before, now);
  if (gained.length > 0)
    report.errors.push(
      `${KNOWN_FLAKY_FILE} gained ${gained.length} test(s):${listed(gained)}\n  ` +
        'Fix the flaky test instead (docs/guide/developer-guide.md, section 10.5); the list only shrinks.',
    );
  return report;
}
