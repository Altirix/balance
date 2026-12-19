/*
 * The lines of the money logic that a pull request changes, as Stryker mutate ranges
 * (`packages/core/src/x.ts:10-14`), one a line. CI passes them to `pnpm mutation` in
 * STRYKER_MUTATE (docs/guide/developer-guide.md, 10.4). Prints nothing when no such line changed.
 * Usage: tsx src/changed-mutants.ts <base commit> [<part>/<parts>]
 * With a part, prints only that share of the lines, so CI can run the mutants in parallel jobs.
 */
import path from 'node:path';
import process from 'node:process';
import { changedSince, ranges } from './diff-coverage';
import { readJson, runIfMain } from './config';

const CORE_SRC = 'packages/core/src/';
/** Files that hold no logic to mutate, as in stryker.config.mjs. */
const SKIPPED = new Set(['index.ts', 'types.ts']);

/**
 * Modules of packages/core that the shards mutate, from stryker.shards.json. A module is a folder
 * of `packages/core/src` or a single file there, named without `.ts`, at any depth
 * (`projection/apply`, `projection/state`).
 */
export function shardModules(shards: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const [name, modules] of Object.entries(shards)) {
    if (name.startsWith('_') || !Array.isArray(modules)) continue;
    for (const m of modules) if (typeof m === 'string') out.add(m);
  }
  return out;
}

/**
 * Whether a file under `packages/core/src`, given as its path parts, is in one of the modules: the
 * file itself without `.ts`, or one of the folders it is in.
 */
export function inModules(parts: string[], modules: Set<string>): boolean {
  const file = parts.join('/').replace(/\.ts$/, '');
  if (modules.has(file)) return true;
  return parts.slice(0, -1).some((_, i) => modules.has(parts.slice(0, i + 1).join('/')));
}

/** Stryker ranges of the changed lines in the shard modules, one run of lines each. */
export function mutateRanges(changed: Map<string, Set<number>>, modules: Set<string>): string[] {
  const out: string[] = [];
  for (const [file, lines] of [...changed].sort(([a], [b]) => a.localeCompare(b))) {
    if (!file.startsWith(CORE_SRC) || !file.endsWith('.ts')) continue;
    const parts = file.slice(CORE_SRC.length).split('/');
    if (!inModules(parts, modules) || SKIPPED.has(parts.at(-1) ?? '')) continue;
    const sorted = [...lines].sort((a, b) => a - b);
    for (const r of ranges(sorted)) out.push(`${file}:${r.includes('-') ? r : `${r}-${r}`}`);
  }
  return out;
}

/**
 * Part `part` (from 1) of `parts` of the ranges: the lines in order, cut into runs of near-equal
 * length. A range on a cut is split there. A rewrite changes whole files, and one job could not
 * mutate them all within its time limit.
 */
export function rangesPart(all: string[], part: number, parts: number): string[] {
  const runs = all.map((r) => {
    const [file = '', span = ''] = r.split(/:(?=[^:]*$)/);
    const [from = 0, to = 0] = span.split('-').map(Number);
    return { file, from, to };
  });
  const total = runs.reduce((sum, r) => sum + r.to - r.from + 1, 0);
  const start = Math.floor((total * (part - 1)) / parts);
  const end = Math.floor((total * part) / parts);
  const out: string[] = [];
  let seen = 0;
  for (const r of runs) {
    const first = Math.max(r.from, r.from + start - seen);
    const last = Math.min(r.to, r.from + end - seen - 1);
    if (first <= last) out.push(`${r.file}:${first}-${last}`);
    seen += r.to - r.from + 1;
  }
  return out;
}

function main(): void {
  const [base, share] = process.argv.slice(2);
  const [part, parts] = (share ?? '1/1').split('/').map(Number);
  if (base === undefined || !Number.isInteger(part) || !Number.isInteger(parts)) {
    console.error('usage: tsx src/changed-mutants.ts <base commit> [<part>/<parts>]');
    process.exit(2);
  }
  const { root, changed } = changedSince(base, CORE_SRC);
  const shards = readJson<Record<string, unknown>>(path.join(root, 'stryker.shards.json'));
  const mutate = rangesPart(mutateRanges(changed, shardModules(shards)), part ?? 1, parts ?? 1);
  if (mutate.length > 0) process.stdout.write(`${mutate.join('\n')}\n`);
}

runIfMain(import.meta.url, main);
