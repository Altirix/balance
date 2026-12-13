/*
 * The lines of the money logic that a pull request changes, as Stryker mutate ranges
 * (`packages/core/src/x.ts:10-14`), one a line. CI passes them to `pnpm mutation` in
 * STRYKER_MUTATE (docs/developer-guide.md, 10.4). Prints nothing when no such line changed.
 * Usage: tsx src/changed-mutants.ts <base commit>
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseDiff, ranges } from './diff-coverage';

const CORE_SRC = 'packages/core/src/';
/** Files that hold no logic to mutate, as in stryker.config.mjs. */
const SKIPPED = new Set(['index.ts', 'types.ts']);

/** Source folders of packages/core that the shards mutate, from stryker.shards.json. */
export function shardFolders(shards: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const [name, folders] of Object.entries(shards)) {
    if (name.startsWith('_') || !Array.isArray(folders)) continue;
    for (const f of folders) if (typeof f === 'string') out.add(f);
  }
  return out;
}

/** Stryker ranges of the changed lines in the shard folders, one run of lines each. */
export function mutateRanges(changed: Map<string, Set<number>>, folders: Set<string>): string[] {
  const out: string[] = [];
  for (const [file, lines] of [...changed].sort(([a], [b]) => a.localeCompare(b))) {
    if (!file.startsWith(CORE_SRC) || !file.endsWith('.ts')) continue;
    const parts = file.slice(CORE_SRC.length).split('/');
    if (parts.length < 2 || !folders.has(parts[0] ?? '') || SKIPPED.has(parts.at(-1) ?? ''))
      continue;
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
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const shards = JSON.parse(readFileSync(path.join(root, 'stryker.shards.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const diff = execFileSync(
    'git',
    ['diff', '--unified=0', '--no-color', `${base}...HEAD`, '--', CORE_SRC],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const mutate = mutateRanges(parseDiff(diff), shardFolders(shards));
  if (mutate.length > 0) process.stdout.write(`${mutate.join('\n')}\n`);
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
