import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inModules, mutateRanges, rangesPart, shardModules } from '../src/changed-mutants';
import { readJson, REPO_ROOT } from '../src/config';

const modules = shardModules({
  _doc: 'comment',
  'split-balance': ['split', 'money', 'balance'],
  projection: ['projection'],
});

describe('changed mutants', () => {
  it('reads the shard modules and skips comment keys', () => {
    expect([...modules]).toEqual(['split', 'money', 'balance', 'projection']);
  });

  it('gives one range a run of changed lines in the shard modules, folders and single files', () => {
    const changed = new Map([
      ['packages/core/src/split/item.ts', new Set([12, 10, 11, 20])],
      ['packages/core/src/money/index.ts', new Set([1])],
      ['packages/core/src/balance.ts', new Set([3, 4])],
      ['packages/core/src/fx.ts', new Set([3])],
      ['packages/core/src/receipt/text/parse.ts', new Set([5])],
      ['packages/core/test/split.test.ts', new Set([5])],
      ['apps/web/src/a.ts', new Set([5])],
      ['packages/core/src/projection/state.ts', new Set([7])],
    ]);
    expect(mutateRanges(changed, modules)).toEqual([
      'packages/core/src/balance.ts:3-4',
      'packages/core/src/projection/state.ts:7-7',
      'packages/core/src/split/item.ts:10-12',
      'packages/core/src/split/item.ts:20-20',
    ]);
  });

  it('takes a changed line of a module named at any depth, and only of that part', () => {
    const nested = shardModules({
      'projection-apply': ['projection/apply', 'projection/stamp'],
    });
    const changed = new Map([
      ['packages/core/src/projection/apply/batch.ts', new Set([4])],
      ['packages/core/src/projection/stamp.ts', new Set([9])],
      ['packages/core/src/projection/state.ts', new Set([7])],
    ]);
    expect(mutateRanges(changed, nested)).toEqual([
      'packages/core/src/projection/apply/batch.ts:4-4',
      'packages/core/src/projection/stamp.ts:9-9',
    ]);
  });

  it('cuts the ranges into parts that together hold every line once', () => {
    const all = [
      'packages/core/src/a.ts:1-10',
      'packages/core/src/b.ts:3-4',
      'packages/core/src/c.ts:7-7',
    ];

    const parts = [1, 2, 3].map((part) => rangesPart(all, part, 3));

    expect(parts).toEqual([
      ['packages/core/src/a.ts:1-4'],
      ['packages/core/src/a.ts:5-8'],
      ['packages/core/src/a.ts:9-10', 'packages/core/src/b.ts:3-4', 'packages/core/src/c.ts:7-7'],
    ]);
  });

  it('gives the whole list as one part', () => {
    const all = ['packages/core/src/a.ts:1-10', 'packages/core/src/b.ts:3-4'];

    expect(rangesPart(all, 1, 1)).toEqual(all);
  });

  it('gives nothing when no shard line changed', () => {
    expect(mutateRanges(new Map(), modules)).toEqual([]);
  });

  // A module that is moved or merged must not drop out of mutation testing unseen.
  it('names only modules that exist in packages/core/src', () => {
    const shards = readJson<Record<string, unknown>>(path.join(REPO_ROOT, 'stryker.shards.json'));
    const src = path.join(REPO_ROOT, 'packages/core/src');
    const missing = [...shardModules(shards)].filter(
      (m) => !existsSync(path.join(src, m)) && !existsSync(path.join(src, `${m}.ts`)),
    );
    expect(missing).toEqual([]);
  });

  // A folder split over several shards lists every part. A file added to it later must land in
  // a shard, and a file in two shards would be mutated twice.
  it('puts each file of a split folder in exactly one shard', () => {
    const shards = readJson<Record<string, unknown>>(path.join(REPO_ROOT, 'stryker.shards.json'));
    const src = path.join(REPO_ROOT, 'packages/core/src');
    const perShard = Object.entries(shards)
      .filter(([name]) => !name.startsWith('_'))
      .map(([name, modules]) => [name, shardModules({ [name]: modules })] as const);
    const splitFolders = new Set(
      [...shardModules(shards)].filter((m) => m.includes('/')).map((m) => m.split('/')[0] ?? ''),
    );
    const files = [...splitFolders].flatMap((folder) =>
      readdirSync(path.join(src, folder), { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.ts') && !['index.ts', 'types.ts'].includes(path.basename(f)))
        .map((f) => [folder, ...f.split(path.sep)]),
    );
    expect(files.length).toBeGreaterThan(0);
    const wrong = files
      .map((parts) => ({
        file: parts.join('/'),
        shards: perShard.filter(([, modules]) => inModules(parts, modules)).map(([n]) => n),
      }))
      .filter((f) => f.shards.length !== 1);
    expect(wrong, 'add the file to one shard in stryker.shards.json').toEqual([]);
  });
});
