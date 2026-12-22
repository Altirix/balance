/**
 * The checks of the six 0.6 rules (CONTRIBUTING.md, "The six rules").
 *
 * Usage: tsx src/rules/cli.ts [lint|duplication|copies|typed|one-offs|boundary|areas|flaky ...] [--base <ref>]
 *        tsx src/rules/cli.ts --write-baseline
 *
 * Two are not of the six: `typed` finds files that no typecheck reads, and `flaky` keeps
 * tools/ci/known-flaky.json from growing.
 *
 * With no check named, runs them all. Exits 1 when a check has an error. Warnings (stale
 * bookkeeping) never fail. `--base` names the commit to compare with (CI: HEAD^1, the pull
 * request's base); by default the merge base with origin/main. `--write-baseline` lowers
 * tools/ci/rules-baseline.json to today's counts (it never raises one).
 */
import process from 'node:process';
import { areasCheck } from './areas';
import { copiesCheck } from './copies';
import { duplicationRatchet, JSCPD_CONFIG, scan } from './duplication-ratchet';
import { lintRatchet, lintTotals } from './lint-ratchet';
import {
  boundaryRatchet,
  flakyRatchet,
  KNOWN_VIOLATIONS_FILE,
  knownViolationsOf,
  oneOffsOf,
  oneOffsRatchet,
  PARTS_FILE,
} from './lists';
import { REPO_ROOT, runIfMain } from '../config';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { typedCheck } from './typed';
import {
  BASELINE_FILE,
  gitAt,
  readBaseline,
  resolveBase,
  writeBaseline,
  type Base,
  type Baseline,
  type Git,
  type Report,
} from './shared';

const CHECKS = {
  lint: lintRatchet,
  duplication: duplicationRatchet,
  copies: (git: Git) => copiesCheck(git),
  typed: (git: Git) => typedCheck(git),
  'one-offs': oneOffsRatchet,
  boundary: boundaryRatchet,
  areas: (git: Git) => areasCheck(git),
  flaky: flakyRatchet,
} satisfies Record<string, (git: Git, base: Base, baseline: Baseline) => Report>;

type CheckName = keyof typeof CHECKS;

function isCheckName(name: string): name is CheckName {
  return Object.hasOwn(CHECKS, name);
}

export interface Options {
  checks: CheckName[];
  base: string | undefined;
  writeBaseline: boolean;
}

export function parseArgs(args: readonly string[]): Options {
  const checks: CheckName[] = [];
  let base: string | undefined;
  let write = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--base') {
      base = args[++i];
      if (base === undefined || base === '')
        throw new Error('--base needs a ref, e.g. --base HEAD^1');
    } else if (arg === '--write-baseline') {
      write = true;
    } else if (isCheckName(arg)) {
      checks.push(arg);
    } else if (arg !== '--') {
      throw new Error(`Unknown argument ${arg}. Checks: ${Object.keys(CHECKS).join(', ')}`);
    }
  }
  return {
    checks: checks.length > 0 ? checks : Object.keys(CHECKS).filter(isCheckName),
    base,
    writeBaseline: write,
  };
}

/** The report as text, and whether it failed. In GitHub Actions, warnings also become annotations. */
export function formatReport(report: Report, github: boolean): string {
  const failed = report.errors.length > 0;
  const out = [`${failed ? 'FAIL' : 'ok'}  ${report.name}`, ...report.lines.map((l) => `  ${l}`)];
  for (const warning of report.warnings) {
    out.push(github ? `::warning title=${report.name}::${warning.split('\n')[0]}` : '');
    out.push(`  warning: ${warning}`);
  }
  for (const error of report.errors) out.push(`  error: ${error}`);
  return out.filter((line) => line !== '').join('\n');
}

/** Lowers each count of the baseline to today's, never raises one. */
export function loweredBaseline(old: Baseline, now: Baseline, fresh: boolean): Baseline {
  const low = (was: number, is: number) => (fresh ? is : Math.min(was, is));
  const rules = new Set([...Object.keys(old.lint), ...Object.keys(now.lint)]);
  const lint: Record<string, number> = {};
  for (const rule of rules) {
    const n = low(old.lint[rule] ?? 0, now.lint[rule] ?? 0);
    if (n > 0) lint[rule] = n;
  }
  return {
    lint,
    duplication: {
      clones: low(old.duplication.clones, now.duplication.clones),
      duplicatedLines: low(old.duplication.duplicatedLines, now.duplication.duplicatedLines),
    },
    oneOffs: low(old.oneOffs, now.oneOffs),
    boundary: low(old.boundary, now.boundary),
  };
}

function currentCounts(git: Git): Baseline {
  const duplication = scan(git.root, readFileSync(resolve(git.root, JSCPD_CONFIG), 'utf8'));
  const known = resolve(git.root, KNOWN_VIOLATIONS_FILE);
  return {
    lint: lintTotals(git),
    duplication: { clones: duplication.clones, duplicatedLines: duplication.duplicatedLines },
    oneOffs: oneOffsOf(readFileSync(resolve(git.root, PARTS_FILE), 'utf8')).length,
    boundary: existsSync(known) ? knownViolationsOf(readFileSync(known, 'utf8')).length : 0,
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const git = gitAt(REPO_ROOT);
  if (options.writeBaseline) {
    const fresh = !existsSync(resolve(REPO_ROOT, BASELINE_FILE));
    writeBaseline(REPO_ROOT, loweredBaseline(readBaseline(REPO_ROOT), currentCounts(git), fresh));
    console.log(`Wrote ${BASELINE_FILE}.`);
    return;
  }
  const base = resolveBase(git, options.base);
  const baseline = readBaseline(REPO_ROOT);
  const github = process.env.GITHUB_ACTIONS === 'true';
  let failed = false;
  for (const name of options.checks) {
    const report = CHECKS[name](git, base, baseline);
    console.log(formatReport(report, github));
    failed ||= report.errors.length > 0;
  }
  if (failed) {
    console.log(
      '\nA 0.6 rule failed (CONTRIBUTING.md, "The six rules"). Each error says what to do.',
    );
    process.exitCode = 1;
  }
}

runIfMain(import.meta.url, main);
