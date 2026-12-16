import { describe, expect, it } from 'vitest';
import { mutateRanges, shardFolders } from '../src/changed-mutants';

const folders = shardFolders({
  _doc: 'comment',
  'split-balance': ['split', 'money'],
  projection: ['projection'],
});

describe('changed mutants', () => {
  it('reads the shard folders and skips comment keys', () => {
    expect([...folders]).toEqual(['split', 'money', 'projection']);
  });

  it('gives one range a run of changed lines in the shard folders', () => {
    const changed = new Map([
      ['packages/core/src/split/item.ts', new Set([12, 10, 11, 20])],
      ['packages/core/src/money/index.ts', new Set([1])],
      ['packages/core/src/receipt/text/parse.ts', new Set([5])],
      ['packages/core/test/split.test.ts', new Set([5])],
      ['apps/web/src/a.ts', new Set([5])],
      ['packages/core/src/projection/state.ts', new Set([7])],
    ]);
    expect(mutateRanges(changed, folders)).toEqual([
      'packages/core/src/projection/state.ts:7-7',
      'packages/core/src/split/item.ts:10-12',
      'packages/core/src/split/item.ts:20-20',
    ]);
  });

  it('gives nothing when no shard line changed', () => {
    expect(mutateRanges(new Map(), folders)).toEqual([]);
  });
});
