import { deriveReceiptShares } from '@balance/core';
import { MemberId, newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildExpensePayload, evaluateExpense } from '../src/features/expenses/expense-draft';
import { scanDraftOf } from '../src/features/scan/hand-off';
import { reviewFromScan } from '../src/features/scan/review';
import { gbpDraft } from './scan-support';

const [ana, ben] = [MemberId.parse(newId()), MemberId.parse(newId())];
const groupMemberIds = [ana, ben];

/** The form's draft of a scanned receipt of 8.40, with `who` on the lines in order. */
function scanned(...who: string[][]) {
  const review = reviewFromScan(gbpDraft(), [], {
    date: '2026-12-15',
    payerId: ana,
    currency: 'GBP',
  });
  const { draft } = scanDraftOf({ ...review, title: 'Corner cafe' }, { groupMemberIds });
  const lines = draft.split.items.lines.map((l, i) => ({ ...l, assignees: who[i] ?? [] }));
  return { ...draft, split: { ...draft.split, items: { ...draft.split.items, lines } } };
}

describe('a scanned receipt saved before everyone took their items', () => {
  it('saves open: the lines keep who has them, the shares are the payer until all are taken', () => {
    const ctx = { currency: 'GBP', groupMemberIds, openReceipt: true };
    for (const draft of [scanned(), scanned([ben])]) {
      expect(evaluateExpense(draft, ctx).split.open).toBe(true);
      const payload = buildExpensePayload(draft, ctx);
      expect(payload.amount).toBe(840);
      expect(payload.shares).toEqual([{ member_id: ana, amount: 840, base_amount: 840 }]);
      if (payload.split.method !== 'item') throw new Error('not a receipt');
      // The same shares as the fold derives for this receipt.
      expect(deriveReceiptShares(payload, payload.split)).toEqual(payload.shares);
    }
  });

  it('counts as usual once every line has someone, and stays refused outside a scan', () => {
    const ctx = { currency: 'GBP', groupMemberIds, openReceipt: true };
    const all = buildExpensePayload(scanned([ana], [ben]), ctx);
    expect(evaluateExpense(scanned([ana], [ben]), ctx).split.open).toBeUndefined();
    expect(all.shares.map((s) => s.member_id).sort()).toEqual([ana, ben].sort());
    expect(evaluateExpense(scanned(), { currency: 'GBP', groupMemberIds }).valid).toBe(false);
    expect(evaluateExpense({ ...scanned(), refund: true }, ctx).split.open).toBeUndefined();
  });
});
