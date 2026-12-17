import { MAX_RECEIPT_ASSIGNEE_ENTRIES, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { ProjectionError, applyEvent, project, type ProjectionState } from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  uid,
  type LogBuilder,
} from './builders';
import * as ref from './reference/index';
import { codeOfFor } from '../support/errors';

const E = uid(KIND.entity, 700);
/** Members on every line of the full receipt. */
const MEMBERS = 20;
/** Lines of the full receipt: MEMBERS x LINES is exactly the cap. */
const LINES = MAX_RECEIPT_ASSIGNEE_ENTRIES / MEMBERS;
const PRICE = 1_000;
const AMOUNT = LINES * PRICE;

const item = (n: number) => uid(KIND.item, n + 1);
const member = (n: number) => uid(KIND.member, n + 1);

/** A group with `MEMBERS + 1` members: the last one is on no line of the full receipt. */
function bigGroup(): { log: LogBuilder; ana: string } {
  const { log, ana } = flatGroup();
  for (let n = 2; n <= MEMBERS; n++) {
    log.add(member(n), body('member.added', memberPayload(`M${n}`)), { author: ana });
  }
  return { log, ana };
}

/** An item split of `LINES` lines whose assignees are `assignees(line)`, each with weight 1. */
function receipt(payer: string, assignees: (line: number) => string[]) {
  const items = Array.from({ length: LINES }, (_, n) => ({
    item_id: item(n),
    price: PRICE,
    assignees: assignees(n).map((member_id) => ({ member_id, weight: 1 })),
  }));
  return expensePayload(AMOUNT, payer, [[payer, AMOUNT]], {
    split: {
      method: 'item',
      inputs: { items, discount: 0, tax: 0, tax_included: false, tip: 0 },
    },
  });
}

const everyone = () => Array.from({ length: MEMBERS }, (_, n) => member(n));

/** Rows that put every one of the `MEMBERS` members on every line, in events of 400 rows. */
function fillRows(): { item_id: string; member_id: string; weight: number }[][] {
  const rows = [];
  for (let n = 0; n < LINES; n++) {
    for (const member_id of everyone()) rows.push({ item_id: item(n), member_id, weight: 1 });
  }
  const events = [];
  for (let i = 0; i < rows.length; i += 400) events.push(rows.slice(i, i + 400));
  return events;
}

/** A log whose receipt holds exactly `MAX_RECEIPT_ASSIGNEE_ENTRIES` entries, all counted. */
function fullReceipt(): { log: LogBuilder; ana: string } {
  const { log, ana } = bigGroup();
  log.add(
    E,
    body(
      'expense.created',
      receipt(ana, () => []),
    ),
  );
  for (const assignments of fillRows()) {
    log.add(E, body('expense.items_assigned', { assignments }));
  }
  return { log, ana };
}

const codeOf = codeOfFor(ProjectionError);

/** Core and the reference fold both refuse `next` after `log`, and accept the log before it. */
function bothRefuse(log: LogBuilder, next: StoredEvent): void {
  expect(project(log.events)).toEqual(ref.project(log.events));
  let message = '';
  try {
    applyEvent(log.state, next);
  } catch (error) {
    if (!(error instanceof ProjectionError)) throw error;
    expect(error.code).toBe('INVARIANT_VIOLATION');
    message = error.message;
  }
  expect(message).toContain('RECEIPT_TOO_LARGE');
  expect(() => ref.project([...log.events, next])).toThrow(ref.ProjectionError);
}

function entries(state: ProjectionState): number {
  const split = state.expenses[E]?.data.split;
  if (split?.method !== 'item') return 0;
  return split.inputs.items.reduce((n, l) => n + l.assignees.length, 0);
}

describe('receipt size cap (M5 security review, U1)', () => {
  it('accepts a receipt at MAX_RECEIPT_ASSIGNEE_ENTRIES, like the reference fold', () => {
    const { log } = fullReceipt();
    expect(entries(log.state)).toBe(MAX_RECEIPT_ASSIGNEE_ENTRIES);
    expect(log.state.expenses[E]?.data.shares).toHaveLength(MEMBERS);
    expect(project(log.events)).toEqual(ref.project(log.events));
  });

  it('refuses an item split over MAX_RECEIPT_ASSIGNEE_ENTRIES on create, update, and items_assigned', () => {
    // items_assigned: one more member on one line of the full receipt.
    const full = fullReceipt();
    const extra = member(MEMBERS + 1);
    full.log.add(extra, body('member.added', memberPayload('Extra')), { author: full.ana });
    const tap = full.log.stamp(
      clientEvent(
        full.log.state,
        E,
        body('expense.items_assigned', {
          assignments: [{ item_id: item(0), member_id: extra, weight: 1 }],
        }),
      ),
    );
    bothRefuse(full.log, tap);

    // create: an open receipt (line 0 has no member) with 99 x 21 = 2,079 entries.
    const over = (line: number) => (line === 0 ? [] : [...everyone(), extra]);
    const created = bigGroup();
    created.log.add(extra, body('member.added', memberPayload('Extra')), { author: created.ana });
    const create = created.log.stamp(
      clientEvent(created.log.state, E, body('expense.created', receipt(created.ana, over))),
    );
    bothRefuse(created.log, create);

    // update: the same split as an edit of a small open receipt.
    const edited = bigGroup();
    edited.log.add(extra, body('member.added', memberPayload('Extra')), { author: edited.ana });
    edited.log.add(
      E,
      body(
        'expense.created',
        receipt(edited.ana, () => []),
      ),
    );
    const update = edited.log.stamp(
      clientEvent(edited.log.state, E, body('expense.updated', receipt(edited.ana, over))),
    );
    bothRefuse(edited.log, update);
  });

  it('accepts a weight change on a full receipt: it adds no entry', () => {
    const { log } = fullReceipt();
    log.add(
      E,
      body('expense.items_assigned', {
        assignments: [{ item_id: item(0), member_id: member(0), weight: 3 }],
      }),
    );
    expect(entries(log.state)).toBe(MAX_RECEIPT_ASSIGNEE_ENTRIES);
    expect(codeOf(() => project(log.events))).toBeUndefined();
    expect(project(log.events)).toEqual(ref.project(log.events));
  });

  it('costs a one-row items_assigned on a full receipt no more than one edit of it', () => {
    const { log } = fullReceipt();
    // The same expense again: an edit that changes nothing still derives the whole receipt.
    const same = log.state.expenses[E]?.data;
    const tap = (weight: number) =>
      log.stamp(
        clientEvent(
          log.state,
          E,
          body('expense.items_assigned', {
            assignments: [{ item_id: item(LINES - 1), member_id: member(0), weight }],
          }),
        ),
      );
    const edit = () => log.stamp(clientEvent(log.state, E, body('expense.updated', same as never)));
    const time = (event: StoredEvent) => {
      const started = performance.now();
      applyEvent(log.state, event);
      return performance.now() - started;
    };
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

    // An edit derives the receipt once. Timed in turns, so a busy machine slows both alike.
    const taps: number[] = [];
    const edits: number[] = [];
    for (let i = 0; i < 21; i++) {
      taps.push(time(tap((i % 2) + 2)));
      edits.push(time(edit()));
    }

    // Before the fix a tap derived the receipt four times (M5 security review, U1): about 3.5
    // times an edit. Done once, it is about 1 to 1.5.
    expect(median(taps) / median(edits)).toBeLessThan(2.5);
  });

  it('a one-row event on a receipt at the cap stays far under the old cost', () => {
    const { log } = fullReceipt();
    for (let i = 0; i < 40; i++) {
      const started = performance.now();
      log.add(
        E,
        body('expense.items_assigned', {
          assignments: [{ item_id: item(i % LINES), member_id: member(1), weight: (i % 2) + 2 }],
        }),
      );
      // A generous bound for each event: the old fold took about 150 ms on a receipt that one
      // create can hold. The test above compares the cost; this only catches a gross regression.
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });
});
