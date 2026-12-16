/*
 * Writes the README badges: one shields.io endpoint JSON file a badge, named <badge>.json, from
 * the reports of a CI or release run. .github/workflows/badges.yml publishes them on the badges
 * branch (docs/guide/developer-guide.md, 10.7). Labels and colours are in badges.config.json.
 * Usage: tsx src/badges.ts <out dir> [--coverage <coverage-summary.json>]
 *          [--mutation <dir of shard reports>] [--lighthouse <manifest.json>]
 * An input that is missing is skipped with a warning, so the other badges still update.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson, REPO_ROOT, runIfMain, toolConfig } from './config';

export interface BadgeStyle {
  label: string;
  /** [lowest percent, shields.io colour], highest first. */
  colors: [number, string][];
}

export interface BadgesConfig {
  branch: string;
  badges: Record<string, BadgeStyle>;
}

export function badge(style: BadgeStyle, percent: number) {
  const color = style.colors.find(([min]) => percent >= min)?.[1] ?? 'lightgrey';
  return { schemaVersion: 1, label: style.label, message: `${percent.toFixed(1)}%`, color };
}

export function coveragePercent(summary: unknown): number {
  const lines = (summary as { total?: { lines?: { pct?: unknown } } }).total?.lines?.pct;
  if (typeof lines !== 'number') throw new Error('coverage summary: no total.lines.pct');
  return lines;
}

type MutationReport = { files: Record<string, { mutants: { status: string }[] }> };

/** Caught (killed or timed out) over every mutant that ran or had no test, as Stryker counts. */
export function mutationPercent(reports: MutationReport[]): number {
  const statuses = reports
    .flatMap((r) => Object.values(r.files).flatMap((f) => f.mutants))
    .map((m) => m.status);
  const caught = statuses.filter((s) => s === 'Killed' || s === 'Timeout').length;
  const valid = statuses.filter((s) =>
    ['Killed', 'Timeout', 'Survived', 'NoCoverage'].includes(s),
  ).length;
  if (valid === 0) throw new Error('mutation reports: no mutants');
  return (caught / valid) * 100;
}

type LighthouseRun = { url: string; isRepresentativeRun: boolean; summary: Record<string, number> };

/** The lowest score of a category over the median run of each page, in percent. */
export function lighthousePercent(manifest: LighthouseRun[], category: string): number {
  const scores = manifest
    .filter((run) => run.isRepresentativeRun)
    .map((run) => run.summary[category])
    .filter((s): s is number => typeof s === 'number');
  if (scores.length === 0) throw new Error(`lighthouse manifest: no ${category} score`);
  return Math.min(...scores) * 100;
}

/** The shard reports named in stryker.shards.json, read from `dir`. */
function mutationReports(dir: string): MutationReport[] {
  const shards = Object.keys(readJson<object>(path.join(REPO_ROOT, 'stryker.shards.json')));
  return shards
    .filter((name) => !name.startsWith('_'))
    .map((shard) => {
      const file = path.join(dir, `${shard}.json`);
      if (!existsSync(file)) throw new Error(`mutation reports: no ${shard}.json in ${dir}`);
      return readJson<MutationReport>(file);
    });
}

/** Each input option, and the badges it gives from the file or folder it names. */
const INPUTS: Record<string, (input: string) => Record<string, number>> = {
  coverage: (file) => ({ coverage: coveragePercent(readJson(file)) }),
  mutation: (dir) => ({ mutation: mutationPercent(mutationReports(dir)) }),
  lighthouse: (file) => {
    const manifest = readJson<LighthouseRun[]>(file);
    return {
      'lighthouse-performance': lighthousePercent(manifest, 'performance'),
      'lighthouse-accessibility': lighthousePercent(manifest, 'accessibility'),
    };
  },
};

function main(): void {
  const [out, ...args] = process.argv.slice(2);
  if (out === undefined)
    throw new Error('usage: tsx src/badges.ts <out dir> [--<input> <path>]...');
  const config = toolConfig<BadgesConfig>('badges.config.json');
  mkdirSync(out, { recursive: true });
  for (let i = 0; i < args.length; i += 2) {
    const [flag = '', input] = [args[i], args[i + 1]];
    const read = INPUTS[flag.slice(2)];
    if (!flag.startsWith('--') || input === undefined || read === undefined) {
      throw new Error(`bad argument: ${flag}`);
    }
    if (!existsSync(input)) {
      console.warn(`badges: skipping ${flag.slice(2)}, ${input} is missing`);
      continue;
    }
    let percents: Record<string, number>;
    try {
      percents = read(input);
    } catch (error) {
      // A release run can lack a shard report; the other badges still update.
      if (flag !== '--mutation') throw error;
      console.warn(`badges: skipping mutation, ${(error as Error).message}`);
      continue;
    }
    for (const [name, percent] of Object.entries(percents)) {
      const style = config.badges[name];
      if (style === undefined) throw new Error(`badges.config.json: no badge ${name}`);
      const file = badge(style, percent);
      writeFileSync(path.join(out, `${name}.json`), `${JSON.stringify(file, null, 2)}\n`);
      console.log(`${name}: ${file.message} (${file.color})`);
    }
  }
}

runIfMain(import.meta.url, main);
