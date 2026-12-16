import type { ExpenseCreatedPayload, MemberId } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computeShares,
  splitAmongPayers,
  validateExpenseInvariants,
  validatePayerLines,
  validateSplitInvariants,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { expectSumsTo, sumOf } from '../support/properties';
import { mirrorSplit, mid, permutedSplitCase, splitCase, withParticipants } from './helpers';

const CATEGORY_ID = '00000001-0000-7000-8000-000000000001';

describe('split properties', () => {
  it('shares sum to the total for every method and valid input', () => {
    fc.assert(
      fc.property(splitCase, (c) => {
        const shares = computeShares(c.total, c.split, { memberIds: c.members });
        expectSumsTo(
          shares.map((s) => s.amount),
          c.total,
        );
        for (const s of shares) {
          expect(s.amount === 0 || s.amount > 0 === c.total > 0).toBe(true);
          expect(Object.is(s.amount, -0)).toBe(false);
        }
      }),
      fcParams(),
    );
  });

  it('gives the same shares for any order of participant rows', () => {
    fc.assert(
      fc.property(permutedSplitCase, ([c, order]) => {
        const context = { memberIds: c.members };
        const reordered = withParticipants(c.split, order);
        expect(computeShares(c.total, reordered, context)).toEqual(
          computeShares(c.total, c.split, context),
        );
      }),
      fcParams(),
    );
  });

  it('equal shares differ by at most 1 minor unit (P7)', () => {
    fc.assert(
      fc.property(
        splitCase.filter((c) => c.split.method === 'equal'),
        (c) => {
          const amounts = computeShares(c.total, c.split, { memberIds: c.members }).map(
            (s) => s.amount,
          );
          expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
        },
      ),
      fcParams(),
    );
  });

  it('a refund of the same size and split cancels the original exactly (D31)', () => {
    fc.assert(
      fc.property(splitCase, (c) => {
        const context = { memberIds: c.members };
        const original = computeShares(c.total, c.split, context);
        const refund = computeShares(0 - c.total, mirrorSplit(c.split), context);
        expect(refund.map((s) => s.member_id)).toEqual(original.map((s) => s.member_id));
        original.forEach((s, i) => expect(s.amount + (refund[i]?.amount ?? 0)).toBe(0));
      }),
      fcParams(),
    );
  });

  it('payers split equally sum to the total, mirror for refunds, and pass validation', () => {
    fc.assert(
      fc.property(
        splitCase.chain((c) =>
          fc.shuffledSubarray(c.members, { minLength: 1 }).map((payers) => [c, payers] as const),
        ),
        ([c, payerIds]) => {
          const context = { memberIds: c.members };
          const ids = payerIds.map(mid);
          const lines = splitAmongPayers(c.total, ids, context);
          expect(sumOf(lines.map((l) => l.amount))).toBe(BigInt(c.total));
          expect(validatePayerLines(c.total, lines, context)).toEqual(lines);
          const refund = splitAmongPayers(0 - c.total, [...ids].reverse(), context);
          lines.forEach((l, i) => expect(l.amount + (refund[i]?.amount ?? 0)).toBe(0));
        },
      ),
      fcParams(),
    );
  });

  it('outputs pass the projection validators', () => {
    fc.assert(
      fc.property(
        splitCase.chain((c) =>
          fc.shuffledSubarray(c.members, { minLength: 1 }).map((payers) => [c, payers] as const),
        ),
        ([c, payerIds]) => {
          const context = { memberIds: c.members };
          const shares = computeShares(c.total, c.split, context);
          const payers = splitAmongPayers(c.total, payerIds.map(mid), context);
          const expense = {
            title: 'Test',
            expense_date: '2026-01-01',
            category_id: CATEGORY_ID,
            amount: c.total,
            currency: c.currency,
            rate: '1',
            rate_source: 'manual',
            base_amount: c.total,
            payers: payers.map((p) => ({ ...p, base_amount: p.amount })),
            split: c.split,
            shares: shares.map((s) => ({ ...s, base_amount: s.amount })),
            items: [],
            preset_id: null,
            recurring_bill_id: null,
            occurrence_date: null,
            note: null,
          } as unknown as ExpenseCreatedPayload;
          expect(validateSplitInvariants(c.split, c.total)).toEqual([]);
          expect(validateExpenseInvariants(expense, { baseCurrency: c.currency })).toEqual([]);
          const memberIds: MemberId[] = shares.map((s) => s.member_id);
          expect(new Set(memberIds).size).toBe(shares.length);
        },
      ),
      fcParams(),
    );
  });
});
