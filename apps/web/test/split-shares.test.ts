import { computeShares } from '@balance/core';
import { newId, type Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  EDITOR_METHODS,
  draftFromSplit,
  evaluateSplit,
} from '../src/features/expenses/split-draft';

const ids = [newId(), newId(), newId()];

function percent(bps: readonly number[]): Split {
  return {
    method: 'percent',
    inputs: {
      participants: ids.map((id, i) => ({ member_id: id as never, basis_points: bps[i] ?? 0 })),
    },
  } as Split;
}

const ctx = (total: number) => ({
  total,
  refund: false,
  currency: 'GBP',
  groupMemberIds: ids,
});

describe('Equal, Shares, Exact in the editors (D50)', () => {
  it('offers three methods, Shares stored as weight', () => {
    expect(EDITOR_METHODS).toEqual(['equal', 'weight', 'exact']);
  });

  it('opens a percent split as Shares with the same numbers', () => {
    const draft = draftFromSplit(percent([5000, 3333, 1667]), 'GBP', {});
    expect(draft.method).toBe('weight');
    expect(ids.map((id) => draft.weight[id])).toEqual(['50', '33.33', '16.67']);
  });

  it('saves an unchanged percent split as the same percent split', () => {
    const split = percent([5000, 3333, 1667]);
    const evaluation = evaluateSplit(draftFromSplit(split, 'GBP', {}), ctx(10_001));
    expect(evaluation.split).toEqual(split);
    expect(evaluation.valid).toBe(true);
  });

  it('saves as Shares once a number changes, or a member leaves the split', () => {
    const draft = draftFromSplit(percent([5000, 3000, 2000]), 'GBP', {});
    const id0 = ids[0] as string;
    const changed = evaluateSplit({ ...draft, weight: { ...draft.weight, [id0]: '60' } }, ctx(100));
    expect(changed.split?.method).toBe('weight');
    const fewer = evaluateSplit({ ...draft, included: ids.slice(1) }, ctx(100));
    expect(fewer.split?.method).toBe('weight');
  });

  it('gives the same shares, to the cent, as percent and as the Shares it opens as', () => {
    // A seeded walk over many percent splits and totals, odd ones included.
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const context = { memberIds: ids };
    for (let run = 0; run < 2000; run += 1) {
      const first = next(10_001);
      const second = next(10_001 - first);
      const bps = [first, second, 10_000 - first - second];
      const total = (next(2) === 0 ? 1 : -1) * (1 + next(1_000_000));
      const draft = draftFromSplit(percent(bps), 'GBP', {});
      // The same numbers saved as Shares, as after an edit that changes nothing.
      const asShares = evaluateSplit({ ...draft, fromPercent: undefined }, ctx(total));
      if (asShares.split === null) continue;
      expect(asShares.split.method).toBe('weight');
      expect(computeShares(total, asShares.split, context)).toEqual(
        computeShares(total, percent(bps), context),
      );
    }
  });
});
