/*
 * Writes the badge files of README.md: one shields.io endpoint JSON file a badge
 * (https://shields.io/badges/endpoint-badge), named <badge>.json, from the reports of a CI or
 * release run. .github/workflows/badges.yml publishes them on the badges branch
 * (docs/developer-guide.md, 10.7). Labels and colours are in badges.config.json.
 * Usage: tsx src/badges.ts <out dir> [--coverage <coverage-summary.json>]
 *          [--mutation <dir of shard reports>] [--lighthouse <manifest.json>]
 * An input that is missing is skipped with a warning, so the other badges still update.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export interface BadgeStyle {
  label: string;
  /** [lowest percent, shields.io colour], highest first. */
  colors: [number, string][];
}

export interface BadgesConfig {
  branch: string;
  badges: Record<string, BadgeStyle>;
}

/** The JSON that shields.io reads from an endpoint badge URL. */
export interface EndpointBadge {
  schemaVersion: 1;
  label: string;
  message: string;
  color: string;
}

/** The badge file for a percent, with the colour of the highest step it reaches. */
export function badge(style: BadgeStyle, percent: number): EndpointBadge {
  const color = style.colors.find(([min]) => percent >= min)?.[1] ?? 'lightgrey';
  return { schemaVersion: 1, label: style.label, message: `${percent.toFixed(1)}%`, color };
}

/** Line coverage in percent from the `total` of a vitest `coverage-summary.json`. */
export function coveragePercent(summary: unknown): number {
  const lines = (summary as { total?: { lines?: { pct?: unknown } } }).total?.lines?.pct;
  if (typeof lines !== 'number') throw new Error('coverage summary: no total.lines.pct');
  return lines;
}

type MutantStatus =
  | 'Killed'
  | 'Survived'
  | 'NoCoverage'
  | 'Timeout'
  | 'CompileError'
  | 'RuntimeError'
  | 'Ignored'
  | 'Pending';

interface MutationReport {
  files: Record<string, { mutants: { status: MutantStatus }[] }>;
}

/**
 * Stryker's mutation score over several reports: caught (killed or timed out) over every
 * mutant that ran or had no test. Errors and ignored mutants do not count, as in Stryker.
 */
export function mutationPercent(reports: MutationReport[]): number {
  let caught = 0;
  let valid = 0;
  for (const report of reports) {
    for (const file of Object.values(report.files)) {
      for (const { status } of file.mutants) {
        if (status === 'Killed' || status === 'Timeout') caught++;
        if (
          status === 'Killed' ||
          status === 'Timeout' ||
          status === 'Survived' ||
          status === 'NoCoverage'
        ) {
          valid++;
        }
      }
    }
  }
  if (valid === 0) throw new Error('mutation reports: no mutants');
  return (caught / valid) * 100;
}

interface LighthouseRun {
  url: string;
  isRepresentativeRun: boolean;
  summary: Record<string, number>;
}

/** The lowest score of a category over the median run of each page, in percent. */
export function lighthousePercent(manifest: LighthouseRun[], category: string): number {
  const scores = manifest
    .filter((run) => run.isRepresentativeRun)
    .map((run) => run.summary[category])
    .filter((s): s is number => typeof s === 'number');
  if (scores.length === 0) throw new Error(`lighthouse manifest: no ${category} score`);
  return Math.min(...scores) * 100;
}

/** Reads the shard reports named in stryker.shards.json. Throws when one is missing. */
function readMutationReports(dir: string, root: string): MutationReport[] {
  const shards = Object.keys(
    JSON.parse(readFileSync(path.join(root, 'stryker.shards.json'), 'utf8')) as object,
  ).filter((name) => !name.startsWith('_'));
  return shards.map((shard) => {
    const file = path.join(dir, `${shard}.json`);
    if (!existsSync(file)) throw new Error(`mutation reports: no ${shard}.json in ${dir}`);
    return JSON.parse(readFileSync(file, 'utf8')) as MutationReport;
  });
}

function parseArgs(argv: string[]): { out: string; inputs: Map<string, string> } {
  const [out, ...rest] = argv;
  const inputs = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (!flag?.startsWith('--') || value === undefined) throw new Error(`bad argument: ${flag}`);
    inputs.set(flag.slice(2), value);
  }
  if (out === undefined)
    throw new Error('usage: tsx src/badges.ts <out dir> [--<input> <path>]...');
  return { out, inputs };
}

/** Badge name to its percent, for each input that is there. */
function percents(inputs: Map<string, string>, root: string): Map<string, number> {
  const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
  const out = new Map<string, number>();
  const usable = (name: string): string | undefined => {
    const file = inputs.get(name);
    if (file === undefined) return undefined;
    if (existsSync(file)) return file;
    console.warn(`badges: skipping ${name}, ${file} is missing`);
    return undefined;
  };
  const coverage = usable('coverage');
  if (coverage !== undefined) out.set('coverage', coveragePercent(readJson(coverage)));
  const mutation = usable('mutation');
  if (mutation !== undefined) {
    try {
      out.set('mutation', mutationPercent(readMutationReports(mutation, root)));
    } catch (error) {
      console.warn(`badges: skipping mutation, ${(error as Error).message}`);
    }
  }
  const lighthouse = usable('lighthouse');
  if (lighthouse !== undefined) {
    const manifest = readJson(lighthouse) as LighthouseRun[];
    out.set('lighthouse-performance', lighthousePercent(manifest, 'performance'));
    out.set('lighthouse-accessibility', lighthousePercent(manifest, 'accessibility'));
  }
  return out;
}

function main(): void {
  const { out, inputs } = parseArgs(process.argv.slice(2));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.join(here, '..', '..', '..');
  const config = JSON.parse(
    readFileSync(path.join(here, '..', 'badges.config.json'), 'utf8'),
  ) as BadgesConfig;
  mkdirSync(out, { recursive: true });
  for (const [name, percent] of percents(inputs, root)) {
    const style = config.badges[name];
    if (style === undefined) throw new Error(`badges.config.json: no badge ${name}`);
    const file = badge(style, percent);
    writeFileSync(path.join(out, `${name}.json`), `${JSON.stringify(file, null, 2)}\n`);
    console.log(`${name}: ${file.message} (${file.color})`);
  }
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
