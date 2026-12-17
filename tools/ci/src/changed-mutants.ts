/*
 * The lines of the money logic that a pull request changes, as Stryker mutate ranges
 * (`packages/core/src/x.ts:10-14`), one a line. CI passes them to `pnpm mutation` in
 * STRYKER_MUTATE (docs/guide/developer-guide.md, 10.4). Prints nothing when no such line changed.
 * Usage: tsx src/changed-mutants.ts <base commit>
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

function main(): void {
  const [base] = process.argv.slice(2);
  if (base === undefined) {
    console.error('usage: tsx src/changed-mutants.ts <base commit>');
    process.exit(2);
  }
  const { root, changed } = changedSince(base, CORE_SRC);
  const shards = readJson<Record<string, unknown>>(path.join(root, 'stryker.shards.json'));
  const mutate = mutateRanges(changed, shardModules(shards));
  if (mutate.length > 0) process.stdout.write(`${mutate.join('\n')}\n`);
}

runIfMain(import.meta.url, main);
