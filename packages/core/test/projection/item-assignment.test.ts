import type { ExpenseCreatedPayload, StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  ProjectionError,
  applyEvent,
  applyPending,
  computeBalances,
  isOpenReceipt,
  project,
  type ProjectionState,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  rollbackBody,
  uid,
  type LogBuilder,
} from './builders';
import * as ref from './reference/index';

const E = uid(KIND.entity, 500);
const PIZZA = uid(KIND.item, 1);
const PASTA = uid(KIND.item, 2);
const WINE = uid(KIND.item, 3);

function line(item_id: string, price: number, members: readonly string[] = []) {
  return { item_id, price, assignees: members.map((member_id) => ({ member_id, weight: 1 })) };
}

/** Open receipt 1800 + 1450 + 2400 + tip 565 = 6215, paid by `payer`, no line assigned. */
function openReceipt(payer: string, extra: Record<string, unknown> = {}) {
  return expensePayload(6215, payer, [[payer, 6215]], {
    split: {
      method: 'item',
      inputs: {
        items: [line(PIZZA, 1800), line(PASTA, 1450), line(WINE, 2400)],
        discount: 0,
        tax: 0,
        tax_included: false,
        tip: 565,
      },
    },
    ...extra,
  });
}

function rows(...list: [string, string, number][]) {
  return {
    assignments: list.map(([item_id, member_id, weight]) => ({ item_id, member_id, weight })),
  };
}

function threeMembers(): { log: LogBuilder; ana: string; ben: string; cy: string } {
  const { log, ana, ben } = flatGroup();
  const cy = uid(KIND.member, 3);
  log.add(cy, body('member.added', memberPayload('Cy')));
  return { log, ana, ben, cy };
}

function dataOf(state: ProjectionState): ExpenseCreatedPayload {
  const data = state.expenses[E]?.data;
  if (data === undefined) throw new Error('no expense');
  return data;
}

function assigneesOf(state: ProjectionState, item: string): string[] {
  const split = dataOf(state).split;
  if (split.method !== 'item') return [];
  return (
    split.inputs.items.find((l) => l.item_id === item)?.assignees.map((a) => a.member_id) ?? []
  );
}

function sameAsReference(events: readonly StoredEvent[]): void {
  expect(project(events)).toEqual(ref.project(events));
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof ProjectionError) return error.code;
    throw error;
  }
}

describe('expense.items_assigned in the fold (M5-05)', () => {
  it('an open receipt adds 0 to every balance', () => {
    const { log, ana } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    expect(isOpenReceipt(dataOf(log.state).split)).toBe(true);
    expect([...computeBalances(log.state).values()].every((v) => v === 0)).toBe(true);
    sameAsReference(log.events);
  });

  it('merges taps on different lines from two phones on the same base version', () => {
    const { log, ana, ben, cy } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    // Both phones saw version 1.
    const t1 = log.add(E, body('expense.items_assigned', rows([PIZZA, ana, 1], [PIZZA, ben, 1])), {
      baseVersion: 1,
      author: ana,
    });
    const t2 = log.add(E, body('expense.items_assigned', rows([PASTA, ana, 1])), {
      baseVersion: 1,
      author: ben,
    });
    const t3 = log.add(E, body('expense.items_assigned', rows([WINE, cy, 1])), {
      baseVersion: 1,
      author: cy,
    });
    expect([t1.conflict, t2.conflict, t3.conflict]).toEqual([false, false, false]);
    expect(log.state.conflicts).toEqual([]);
    expect(dataOf(log.state).shares.map((s) => [s.member_id, s.amount])).toEqual([
      [ana, 2585],
      [ben, 990],
      [cy, 2640],
    ]);
    const balances = computeBalances(log.state);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
    expect(balances.get(ana)).toBe(6215 - 2585);
    sameAsReference(log.events);
  });

  it('keeps both members when two phones tap the same line at once', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ana, 1])), { baseVersion: 1 });
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])), { baseVersion: 1 });
    expect(assigneesOf(log.state, PIZZA)).toEqual([ana, ben]);
    sameAsReference(log.events);
  });

  it('the last row by seq wins for one line and member', () => {
    const { log, ana } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ana, 1])), { baseVersion: 1 });
    log.add(E, body('expense.items_assigned', rows([PIZZA, ana, 0])), { baseVersion: 1 });
    expect(assigneesOf(log.state, PIZZA)).toEqual([]);
    sameAsReference(log.events);
  });

  it('a counted receipt becomes open again when a line loses its last member', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    log.add(
      E,
      body('expense.items_assigned', rows([PIZZA, ben, 1], [PASTA, ben, 1], [WINE, ben, 1])),
    );
    expect(isOpenReceipt(dataOf(log.state).split)).toBe(false);
    expect(computeBalances(log.state).get(ben)).toBe(-6215);
    log.add(E, body('expense.items_assigned', rows([WINE, ben, 0])));
    expect(isOpenReceipt(dataOf(log.state).split)).toBe(true);
    expect(computeBalances(log.state).get(ben)).toBe(0);
    sameAsReference(log.events);
  });

  it('skips taps on a line that an edit removed, and the stale edit raises a conflict', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])), { baseVersion: 1 });
    // Ana edits from version 1: Wine is gone and the tip is now 0; she did not see Ben's tap.
    const edit = expensePayload(3250, ana, [[ana, 3250]], {
      split: {
        method: 'item',
        inputs: {
          items: [line(PIZZA, 1800), line(PASTA, 1450)],
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
        },
      },
    });
    const updated = log.add(E, body('expense.updated', edit), { baseVersion: 1 });
    expect(updated.conflict).toBe(true);
    expect(assigneesOf(log.state, PIZZA)).toEqual([]);
    // A pending tap on Wine arrives after the edit: no change, the version still moves.
    log.add(E, body('expense.items_assigned', rows([WINE, ben, 1], [PASTA, ben, 1])), {
      baseVersion: 1,
    });
    expect(assigneesOf(log.state, PASTA)).toEqual([ben]);
    expect(log.state.expenses[E]?.version).toBe(4);
    sameAsReference(log.events);
  });

  it('taps on an expense that uses another method change nothing', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', expensePayload(1000, ana, [[ana, 1000]])));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])));
    expect(dataOf(log.state).split.method).toBe('equal');
    expect(log.state.expenses[E]?.version).toBe(2);
    sameAsReference(log.events);
  });

  it('a deleted receipt takes taps and stays deleted; restore shows them', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    log.add(E, body('expense.deleted'));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])), { baseVersion: 1 });
    expect(log.state.expenses[E]?.deleted).toBe(true);
    expect(assigneesOf(log.state, PIZZA)).toEqual([ben]);
    log.add(E, body('expense.restored'));
    expect(log.state.expenses[E]?.deleted).toBe(false);
    sameAsReference(log.events);
  });

  it('a rollback brings back an earlier assignment; later taps apply to it', () => {
    const { log, ana, ben, cy } = threeMembers();
    const created = log.add(E, body('expense.created', openReceipt(ana)));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])));
    log.add(E, rollbackBody('expense', created.id));
    expect(assigneesOf(log.state, PIZZA)).toEqual([]);
    log.add(E, body('expense.items_assigned', rows([PIZZA, cy, 1])));
    expect(assigneesOf(log.state, PIZZA)).toEqual([cy]);
    sameAsReference(log.events);
  });

  it('a foreign receipt allocates share base amounts from the stored base amount', () => {
    const { log, ana, ben } = threeMembers();
    log.add(
      E,
      body(
        'expense.created',
        openReceipt(ana, {
          currency: 'USD',
          rate: '0.5',
          rate_source: 'manual',
          base_amount: 3108,
          payers: [{ member_id: ana, amount: 6215, base_amount: 3108 }],
          shares: [{ member_id: ana, amount: 6215, base_amount: 3108 }],
        }),
      ),
    );
    log.add(
      E,
      body('expense.items_assigned', rows([PIZZA, ana, 1], [PASTA, ben, 1], [WINE, ben, 1])),
    );
    const shares = dataOf(log.state).shares;
    expect(shares.reduce((a, s) => a + s.base_amount, 0)).toBe(3108);
    expect(shares.map((s) => s.base_amount)).toEqual([990, 2118]);
    sameAsReference(log.events);
  });

  it('works as a pending event on the client', () => {
    const { log, ana, ben } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    const pending = clientEvent(
      log.state,
      E,
      body('expense.items_assigned', rows([PIZZA, ben, 1])),
    );
    const view = applyPending(log.state, [pending]);
    expect(view.failed).toEqual([]);
    expect(assigneesOf(view.state, PIZZA)).toEqual([ben]);
  });
});

describe('a hostile client cannot make shares that do not sum to the total', () => {
  function rejected(payload: Record<string, unknown>): string | null {
    const { log } = threeMembers();
    return codeOf(() => log.add(E, body('expense.created', payload)));
  }

  it('refuses a complete receipt whose shares are the payer lines (I18)', () => {
    const { ana, ben } = threeMembers();
    const p = openReceipt(ana);
    const split = p.split as { inputs: { items: ReturnType<typeof line>[] } };
    const full = {
      ...p,
      split: {
        ...(p.split as object),
        inputs: {
          ...split.inputs,
          items: split.inputs.items.map((l) => ({
            ...l,
            assignees: [{ member_id: ben, weight: 1 }],
          })),
        },
      },
    };
    expect(rejected(full)).toBe('INVARIANT_VIOLATION');
  });

  it('refuses an open receipt whose shares are not the payer lines (I21)', () => {
    const { ana, ben } = threeMembers();
    const p = openReceipt(ana, {
      shares: [
        { member_id: ana, amount: 3215, base_amount: 3215 },
        { member_id: ben, amount: 3000, base_amount: 3000 },
      ],
    });
    expect(rejected(p)).toBe('INVARIANT_VIOLATION');
  });

  it('refuses an open receipt whose lines do not sum to the amount (I14)', () => {
    const { ana } = threeMembers();
    const p = openReceipt(ana);
    expect(rejected({ ...p, amount: 6000, base_amount: 6000 })).toBe('INVARIANT_VIOLATION');
  });

  it('refuses a tap that names a member outside the group', () => {
    const { log, ana } = threeMembers();
    log.add(E, body('expense.created', openReceipt(ana)));
    const stranger = uid(KIND.member, 77);
    expect(
      codeOf(() => log.add(E, body('expense.items_assigned', rows([PIZZA, stranger, 1])))),
    ).toBe('UNKNOWN_REFERENCE');
    // The reference fold refuses it too.
    const event = log.stamp(
      clientEvent(log.state, E, body('expense.items_assigned', rows([PIZZA, stranger, 1]))),
    );
    expect(codeOf(() => applyEvent(log.state, event))).toBe('UNKNOWN_REFERENCE');
    expect(() => ref.project([...log.events, event])).toThrow(ref.ProjectionError);
  });

  it('refuses a tap that leaves a member with only a discount line, while counted', () => {
    const { log, ana, ben } = threeMembers();
    const p = expensePayload(1500, ana, [[ana, 1500]], {
      split: {
        method: 'item',
        inputs: {
          items: [line(PIZZA, 1800), line(PASTA, -300)],
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
        },
      },
    });
    log.add(E, body('expense.created', p));
    log.add(E, body('expense.items_assigned', rows([PIZZA, ana, 1], [PASTA, ben, 1])));
    // Ben has only the -300 line: the receipt stays open and counts for nobody.
    expect(isOpenReceipt(dataOf(log.state).split)).toBe(true);
    expect(dataOf(log.state).shares).toEqual(dataOf(log.state).payers);
    log.add(E, body('expense.items_assigned', rows([PIZZA, ben, 1])));
    expect(dataOf(log.state).shares.map((s) => s.amount)).toEqual([900, 600]);
    sameAsReference(log.events);
  });
});
