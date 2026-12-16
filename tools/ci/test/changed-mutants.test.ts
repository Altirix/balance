import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mutateRanges, shardModules } from '../src/changed-mutants';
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
});
