import { describe, expect, it } from 'vitest';
import {
  liveRefunds,
  refundLinkViolations,
  refundOriginal,
  refundStatus,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';
import { stateRefundViolations } from '../support/state-invariants';

/*
 * The link rules of I29 (03 Data model), one rule a test, on hand-made records. The folds and the
 * property tests reach them through events; these pin each check and its message, so a rule that
 * stops firing fails here by name.
 */

const ANA = 'ana';
const BEN = 'ben';

interface ExpenseOptions {
  amount?: number;
  currency?: string;
  shares?: [string, number][];
  refundOf?: string;
  deleted?: boolean;
  date?: string;
}

/** An expense record: Ana pays, the shares are given (default Ana and Ben, half each). */
function expense(id: string, options: ExpenseOptions = {}): ExpenseRecord {
  const amount = options.amount ?? 10_000;
  const shares = options.shares ?? [
    [ANA, amount / 2],
    [BEN, amount / 2],
  ];
  return {
    id,
    version: 1,
    lastSeq: 1,
    lastEventId: `event-${id}`,
    conflict: false,
    batchId: null,
    deleted: options.deleted ?? false,
    data: {
      amount,
      expense_date: options.date ?? '2026-01-10',
      currency: options.currency ?? 'GBP',
      shares: shares.map(([member_id, a]) => ({ member_id, amount: a })),
      payers: [{ member_id: ANA, amount, base_amount: amount }],
      ...(options.refundOf === undefined ? {} : { refund_of: options.refundOf }),
    },
  } as unknown as ExpenseRecord;
}

/** A refund of `amount` (positive) given back by share, half each unless `shares` says. */
function refund(id: string, of: string, amount: number, options: ExpenseOptions = {}) {
  return expense(id, {
    amount: -amount,
    shares: options.shares ?? [
      [ANA, -amount / 2],
      [BEN, -amount / 2],
    ],
    refundOf: of,
    ...(options.currency === undefined ? {} : { currency: options.currency }),
    ...(options.deleted === undefined ? {} : { deleted: options.deleted }),
    ...(options.date === undefined ? {} : { date: options.date }),
  });
}

/** A state with these expenses, and the refund index built from their links. */
function stateOf(...records: ExpenseRecord[]): ProjectionState {
  const expenses: Record<string, ExpenseRecord> = {};
  const refunds: Record<string, string[]> = {};
  for (const r of records) {
    expenses[r.id] = r;
    const link = r.data.refund_of;
    if (link !== undefined) (refunds[link] ??= []).push(r.id);
  }
  return { expenses, refunds } as unknown as ProjectionState;
}

const messages = (v: readonly { invariant: string; message: string }[]) =>
  v.map((x) => `${x.invariant}: ${x.message}`);

describe('liveRefunds', () => {
  it('lists the live refunds in index order and leaves deleted ones out', () => {
    const state = stateOf(
      expense('dinner'),
      refund('r1', 'dinner', 1_000),
      refund('r2', 'dinner', 1_000, { deleted: true }),
      refund('r3', 'dinner', 1_000),
    );
    expect(liveRefunds(state, 'dinner').map((r) => r.id)).toEqual(['r1', 'r3']);
    expect(liveRefunds(state, 'lunch')).toEqual([]);
    const dangling = { ...state, refunds: { dinner: ['r1', 'ghost'] } } as ProjectionState;
    expect(liveRefunds(dangling, 'dinner').map((r) => r.id)).toEqual(['r1']);
  });

  it('puts the next record in place of its stored one, or adds it when it is new', () => {
    const state = stateOf(expense('dinner'), refund('r1', 'dinner', 1_000));
    const changed = refund('r1', 'dinner', 2_000);
    expect(liveRefunds(state, 'dinner', changed)).toEqual([changed]);
    const added = refund('r2', 'dinner', 500);
    expect(liveRefunds(state, 'dinner', added).map((r) => r.id)).toEqual(['r1', 'r2']);
    const gone = refund('r1', 'dinner', 1_000, { deleted: true });
    expect(liveRefunds(state, 'dinner', gone)).toEqual([]);
  });
});

describe('refundLinkViolations for a refund', () => {
  it('accepts a refund within the caps', () => {
    const state = stateOf(expense('dinner'));
    expect(refundLinkViolations(state, refund('r1', 'dinner', 4_000), undefined)).toEqual([]);
  });

  it('refuses a change of the link, and a link added to a plain expense', () => {
    const state = stateOf(expense('dinner'), expense('lunch'), refund('r1', 'dinner', 1_000));
    const moved = refund('r1', 'lunch', 1_000);
    expect(messages(refundLinkViolations(state, moved, refund('r1', 'dinner', 1_000)))).toEqual([
      'I29: the refund link of r1 cannot change',
    ]);
    expect(messages(refundLinkViolations(state, moved, expense('r1')))).toEqual([
      'I29: the refund link of r1 cannot change',
    ]);
  });

  it('lets a refund be deleted whatever its original is', () => {
    const state = stateOf(refund('r1', 'gone', 1_000));
    const deleted = refund('r1', 'gone', 1_000, { deleted: true });
    expect(refundLinkViolations(state, deleted, refund('r1', 'gone', 1_000))).toEqual([]);
  });

  it('refuses a refund of no expense, of itself, or of a deleted expense', () => {
    const state = stateOf(expense('dinner', { deleted: true }));
    expect(messages(refundLinkViolations(state, refund('r1', 'nope', 100), undefined))).toEqual([
      'I29: refund r1 names no expense nope',
    ]);
    const self = stateOf(expense('r1'));
    expect(messages(refundLinkViolations(self, refund('r1', 'r1', 100), undefined))).toEqual([
      'I29: refund r1 names no expense r1',
    ]);
    expect(messages(refundLinkViolations(state, refund('r1', 'dinner', 100), undefined))).toEqual([
      'I29: refund r1 names deleted expense dinner',
    ]);
  });

  it('refuses a refund of a refund, and of an expense of 0 or less', () => {
    const state = stateOf(
      expense('dinner'),
      refund('r1', 'dinner', 1_000),
      expense('free', { amount: 0, shares: [[ANA, 0]] }),
      expense('credit', { amount: -500, shares: [[ANA, -500]] }),
      // A linked expense above 0 cannot be stored, but the rule names the link, not only the sign.
      expense('odd', { refundOf: 'dinner' }),
    );
    for (const target of ['r1', 'free', 'credit', 'odd']) {
      expect(messages(refundLinkViolations(state, refund('r9', target, 100), undefined))).toEqual([
        `I29: refund r9 names refund ${target}`,
      ]);
    }
  });

  it('refuses a refund in another currency, also next to one in the same currency', () => {
    const state = stateOf(expense('dinner'), refund('r0', 'dinner', 1_000));
    const euro = refund('r1', 'dinner', 1_000, { currency: 'EUR' });
    expect(messages(refundLinkViolations(state, euro, undefined))).toEqual([
      'I29: a refund of dinner is in another currency',
    ]);
  });

  it('accepts refunds that sum to the whole amount, and refuses one minor unit more', () => {
    const state = stateOf(expense('dinner'), refund('r1', 'dinner', 6_000));
    expect(refundLinkViolations(state, refund('r2', 'dinner', 4_000), undefined)).toEqual([]);
    const over = refund('r2', 'dinner', 4_002, {
      shares: [
        [ANA, -2_000],
        [BEN, -2_002],
      ],
    });
    expect(messages(refundLinkViolations(state, over, undefined))).toEqual([
      'I29: refunds of dinner sum to 10002, more than 10000',
      'I29: refunds of dinner give ben back 5002, more than the share',
    ]);
  });

  it('refuses a refund that gives one member back more than their share', () => {
    const state = stateOf(expense('dinner'));
    const lopsided = refund('r1', 'dinner', 6_000, {
      shares: [
        [ANA, -1_000],
        [BEN, -5_001],
      ],
    });
    expect(messages(refundLinkViolations(state, lopsided, undefined))).toEqual([
      'I29: refunds of dinner give ben back 5001, more than the share',
    ]);
    const stranger = refund('r1', 'dinner', 100, { shares: [['cleo', -100]] });
    expect(messages(refundLinkViolations(state, stranger, undefined))).toEqual([
      'I29: refunds of dinner give cleo back 100, more than the share',
    ]);
  });
});

describe('refundLinkViolations for an original', () => {
  const withRefund = () => stateOf(expense('dinner'), refund('r1', 'dinner', 4_000));

  it('lets an expense with no live refunds change freely', () => {
    const state = stateOf(expense('dinner'), refund('r1', 'dinner', 4_000, { deleted: true }));
    const next = expense('dinner', { amount: 0, shares: [[ANA, 0]], deleted: true });
    expect(refundLinkViolations(state, next, expense('dinner'))).toEqual([]);
  });

  it('refuses a delete while refunds are live', () => {
    const next = expense('dinner', { deleted: true });
    expect(messages(refundLinkViolations(withRefund(), next, expense('dinner')))).toEqual([
      'I29: expense dinner has refunds; delete them first',
    ]);
  });

  it('refuses an amount of 0 or less while refunds are live, and accepts 1 minor unit', () => {
    for (const amount of [0, -100]) {
      const next = expense('dinner', { amount, shares: [[ANA, amount]] });
      expect(messages(refundLinkViolations(withRefund(), next, expense('dinner')))).toEqual([
        'I29: expense dinner has refunds and must stay above 0',
      ]);
    }
    const tiny = expense('dinner', { amount: 1, shares: [[ANA, 1]] });
    expect(messages(refundLinkViolations(withRefund(), tiny, expense('dinner')))).toEqual([
      'I29: refunds of dinner sum to 4000, more than 1',
      'I29: refunds of dinner give ana back 2000, more than the share',
      'I29: refunds of dinner give ben back 2000, more than the share',
    ]);
  });

  it('keeps the caps when the original is edited', () => {
    const lower = expense('dinner', { amount: 4_000 });
    expect(refundLinkViolations(withRefund(), lower, expense('dinner'))).toEqual([]);
    const euro = expense('dinner', { currency: 'EUR' });
    expect(messages(refundLinkViolations(withRefund(), euro, expense('dinner')))).toEqual([
      'I29: a refund of dinner is in another currency',
    ]);
  });
});

describe('stateRefundViolations', () => {
  it('accepts a state whose refunds keep the rules', () => {
    expect(
      stateRefundViolations(stateOf(expense('dinner'), refund('r1', 'dinner', 1_000))),
    ).toEqual([]);
  });

  it('refuses an index entry whose expense is missing or names another original', () => {
    const state = stateOf(expense('dinner'), expense('lunch'), refund('r1', 'lunch', 100));
    const broken = { ...state, refunds: { dinner: ['r1'], lunch: ['r1', 'ghost'] } };
    expect(messages(stateRefundViolations(broken as ProjectionState))).toEqual([
      'I29: the refund index of dinner is wrong',
      'I29: the refund index of lunch is wrong',
    ]);
  });

  it('skips an original whose refunds are all deleted', () => {
    const state = stateOf(refund('r1', 'gone', 100, { deleted: true }));
    expect(stateRefundViolations(state)).toEqual([]);
  });

  it('refuses live refunds of a missing expense, of a refund, or of an expense of 0', () => {
    const missing = stateOf(refund('r1', 'gone', 100));
    const ofRefund = stateOf(
      expense('dinner'),
      refund('r1', 'dinner', 100),
      refund('r2', 'r1', 50),
    );
    const odd = stateOf(
      expense('dinner'),
      expense('odd', { refundOf: 'dinner' }),
      refund('r1', 'odd', 100),
    );
    expect(messages(stateRefundViolations(odd))).toContain(
      'I29: live refunds of odd name no expense',
    );
    const ofZero = stateOf(
      expense('free', { amount: 0, shares: [[ANA, 0]] }),
      refund('r1', 'free', 0, { shares: [[ANA, 0]] }),
    );
    expect(messages(stateRefundViolations(missing))).toEqual([
      'I29: live refunds of gone name no expense',
    ]);
    expect(messages(stateRefundViolations(ofRefund))).toEqual([
      'I29: live refunds of r1 name no expense',
    ]);
    expect(messages(stateRefundViolations(ofZero))).toEqual([
      'I29: live refunds of free name no expense',
    ]);
  });

  it('checks the caps of each original', () => {
    const state = stateOf(
      expense('dinner'),
      refund('r1', 'dinner', 6_000),
      refund('r2', 'dinner', 6_000),
    );
    expect(messages(stateRefundViolations(state))).toEqual([
      'I29: refunds of dinner sum to 12000, more than 10000',
      'I29: refunds of dinner give ana back 6000, more than the share',
      'I29: refunds of dinner give ben back 6000, more than the share',
    ]);
  });
});

describe('refundStatus and refundOriginal', () => {
  it('has no status for a refund, an expense of 0 or less, a deleted or a missing expense', () => {
    const state = stateOf(
      expense('dinner'),
      refund('r1', 'dinner', 1_000),
      // A linked expense above 0 cannot be stored; the status still names the link.
      expense('odd', { refundOf: 'dinner' }),
      expense('free', { amount: 0, shares: [[ANA, 0]] }),
      expense('gone', { deleted: true }),
    );
    for (const id of ['r1', 'odd', 'free', 'gone', 'nope'])
      expect(refundStatus(state, id)).toBeNull();
  });

  it('sums the live refunds by date, then in log order', () => {
    const state = stateOf(
      expense('dinner'),
      refund('late', 'dinner', 1_000, { date: '2026-02-01' }),
      refund('early', 'dinner', 2_000, { date: '2026-01-15' }),
      refund('same', 'dinner', 3_000, { date: '2026-01-15' }),
    );
    const status = refundStatus(state, 'dinner');
    expect(status?.refunds.map((r) => r.id)).toEqual(['early', 'same', 'late']);
    expect([status?.refunded, status?.remaining, status?.kind]).toEqual([6_000, 4_000, 'partial']);
  });

  it('finds the original of a linked refund, also a deleted one, and nothing for others', () => {
    const state = stateOf(expense('dinner', { deleted: true }), refund('r1', 'dinner', 100));
    const r1 = state.expenses.r1 as ExpenseRecord;
    expect(refundOriginal(state, r1)?.id).toBe('dinner');
    expect(refundOriginal(state, state.expenses.dinner as ExpenseRecord)).toBeUndefined();
  });
});
