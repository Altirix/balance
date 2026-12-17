/*
 * Splits the unit test files into CI parts of about the same length (`vitest --shard=<n>/<count>`).
 *
 * Vitest's own split gives each part the same number of files, so a part that draws the slow ones
 * (the migrations, the PIN routes, the merge simulation) runs a minute longer than the others.
 * This one hands out the files longest first, each to the part with the least time so far, by the
 * times in tools/ci/unit-timings.json (`pnpm test:timings` writes them from a run). A file with no
 * time counts as the median. The times only steer the split: a stale file never fails a run, and
 * past a tenth of the files missing, CI shows a warning to write them again.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** Seconds per test file, by path from the repository root. */
export type UnitTimings = Record<string, number>;

const TIMINGS_FILE = fileURLToPath(new URL('../unit-timings.json', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** What every file costs on top of its tests (worker start, environment, imports), in seconds. */
const FILE_COST = 0.5;

/** Above this share of files with no time, CI warns that the times are stale. */
const STALE_SHARE = 0.1;

/**
 * The files of part `index` (1-based) of `count`: longest first, each to the part with the least
 * time so far. Ties go by path, so every CI job computes the same split.
 */
export function partOf<T>(
  files: readonly T[],
  index: number,
  count: number,
  key: (file: T) => string,
  seconds: (file: T) => number,
): T[] {
  const sorted = [...files].sort((a, b) => {
    const diff = seconds(b) - seconds(a);
    if (diff !== 0) return diff;
    return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
  });
  const totals = Array.from({ length: count }, () => 0);
  const parts: T[][] = Array.from({ length: count }, () => []);
  for (const file of sorted) {
    const lightest = totals.indexOf(Math.min(...totals));
    totals[lightest] = (totals[lightest] ?? 0) + seconds(file) + FILE_COST;
    parts[lightest]?.push(file);
  }
  return parts[index - 1] ?? [];
}

/** The time of each path, the median for a path with none, and the paths with none. */
export function timesFor(
  paths: readonly string[],
  timings: UnitTimings,
): { seconds: Map<string, number>; missing: string[] } {
  const known = Object.values(timings).sort((a, b) => a - b);
  const median = known.length === 0 ? 1 : (known[Math.floor(known.length / 2)] ?? 1);
  const missing = paths.filter((p) => timings[p] === undefined);
  return { seconds: new Map(paths.map((p) => [p, timings[p] ?? median])), missing };
}

/** The times of a Vitest JSON report (`--reporter=json`), by path from `root`, to 0.1 s. */
export function timingsFromReport(
  report: { testResults: { name: string; startTime: number; endTime: number }[] },
  root: string,
): UnitTimings {
  const entries = report.testResults
    .map((file) => [
      path.relative(root, file.name).split(path.sep).join('/'),
      Math.round((file.endTime - file.startTime) / 100) / 10,
    ])
    .sort(([a], [b]) => (a! < b! ? -1 : 1));
  return Object.fromEntries(entries) as UnitTimings;
}

function readTimings(): UnitTimings {
  try {
    return JSON.parse(readFileSync(TIMINGS_FILE, 'utf8')) as UnitTimings;
  } catch {
    return {};
  }
}

/** A seeded shuffle, the same order for the same seed (`--sequence.seed`). */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * The sequencer of the root Vitest config: parts by time, and with `--sequence.shuffle` the files
 * in a new order seeded by `--sequence.seed`, as Vitest's own shuffle does (TR8).
 */
export default class TimedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const rel = (spec: TestSpecification) =>
      path.relative(REPO_ROOT, spec.moduleId).split(path.sep).join('/');
    const { seconds, missing } = timesFor(files.map(rel), readTimings());
    if (missing.length > files.length * STALE_SHARE && index === 1) {
      console.warn(
        `::warning title=Unit timings::${missing.length} of ${files.length} test files have no time in tools/ci/unit-timings.json, so the CI parts are uneven. Run: pnpm test:timings`,
      );
    }
    return partOf(files, index, count, rel, (spec) => seconds.get(rel(spec)) ?? 1);
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shuffle, seed } = this.ctx.config.sequence;
    if (!shuffle) return super.sort(files);
    const byName = [...files].sort((a, b) => {
      const ka = `${a.project.name}\0${a.moduleId}`;
      const kb = `${b.project.name}\0${b.moduleId}`;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    return shuffled(byName, seed);
  }
}

/** `pnpm test:timings`: the times of a JSON report into tools/ci/unit-timings.json. */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = process.argv[2];
  if (report === undefined) throw new Error('Usage: unit-shards.ts <vitest JSON report>');
  const timings = timingsFromReport(JSON.parse(readFileSync(report, 'utf8')), REPO_ROOT);
  writeFileSync(TIMINGS_FILE, `${JSON.stringify(timings, null, 2)}\n`);
  console.log(`${Object.keys(timings).length} files written to ${TIMINGS_FILE}`);
}
