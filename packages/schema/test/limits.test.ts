import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod/mini';
import * as l from '../src/limits';
import {
  BaseAmountLine,
  CreateGroupResponse,
  CurrencyCode,
  DeviceId,
  ExpenseItems,
  ExpenseItemsAssignedPayload,
  ExpenseRateConfirmedPayload,
  ExpenseCreatedPayload,
  GroupResponse,
  IsoDate,
  ItemSplitInputs,
  MAX_ERROR_MESSAGE_LENGTH,
  MAX_EXPENSE_ITEM_ROWS,
  MAX_GROUP_NAME_LENGTH,
  MAX_INITIAL_MEMBERS,
  MAX_ITEM_ASSIGNMENTS_PER_EVENT,
  MAX_MEMBER_PERIODS,
  MAX_PAYMENT_HANDLES,
  MAX_MEMBERS_PER_GROUP,
  MAX_NOTE_LENGTH,
  MAX_PULL_LIMIT,
  MAX_PUSH_EVENTS,
  MAX_RATE_LENGTH,
  MAX_RECEIPT_ITEMS,
  MemberAddedPayload,
  MemberPeriods,
  newId,
  Note,
  PaymentHandles,
  PullResponse,
  PushRejectedResponse,
  PushResponse,
  Rate,
  Sha256Hex,
  Split,
  Timestamp,
  TimeZone,
  UuidV7,
  label,
} from '../src/index';
import { expenseState, ids } from './fixtures';

/** Big enough that a quadratic check would take seconds; a bounded one takes microseconds. */
const HUGE = 500_000;

/** Expects exactly one issue, a `too_big` at `path`: the size rule rejected the input alone. */
function expectOnlyTooBig(schema: z.ZodMiniType, value: unknown, path: (string | number)[] = []) {
  const result = schema.safeParse(value);
  expect(result.success).toBe(false);
  expect(result.error?.issues.map((i) => [i.code, i.path])).toEqual([['too_big', path]]);
}

/**
 * Zod's own length check probes for a high surrogate before it counts code points. That probe is
 * linear and is part of the length rule, so it is not counted.
 */
const ZOD_LENGTH_PROBE = String.raw`[\uD800-\uDBFF]`;

/** Calls of a spied method whose receiver or first argument is the oversized input. */
function hugeCalls(spy: { mock: { calls: unknown[][]; contexts: unknown[] } }): number {
  const big = (v: unknown) =>
    (typeof v === 'string' || v instanceof String) && String(v).length >= HUGE;
  return spy.mock.calls.filter((args, i) => {
    const self = spy.mock.contexts[i];
    if (self instanceof RegExp && self.source === ZOD_LENGTH_PROBE) return false;
    return big(args[0]) || big(self);
  }).length;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('F1: Rate length is enforced before any pattern runs', () => {
  it('rejects the review input by the length rule, without running a pattern or refinement', () => {
    const test = vi.spyOn(RegExp.prototype, 'test');
    const replace = vi.spyOn(String.prototype, 'replace');
    const input = `1.${'0'.repeat(HUGE)}1`;
    expectOnlyTooBig(Rate, input);
    expectOnlyTooBig(Rate, `${'0'.repeat(HUGE)}1`);
    expect(hugeCalls(test)).toBe(0);
    expect(hugeCalls(replace)).toBe(0);
  });

  it('still counts significant digits at the length limit', () => {
    expect(Rate.safeParse(`1.${'0'.repeat(MAX_RATE_LENGTH - 3)}`).success).toBe(true);
    expect(Rate.safeParse(`1.${'0'.repeat(MAX_RATE_LENGTH - 4)}1`).success).toBe(false);
    expect(Rate.safeParse(`0.${'0'.repeat(20)}123`).success).toBe(true);
  });
});

describe('every string has a length bound that aborts first', () => {
  const longText = 'a'.repeat(HUGE);
  const cases: [string, z.ZodMiniType][] = [
    ['UuidV7', UuidV7],
    ['DeviceId', DeviceId],
    ['CurrencyCode', CurrencyCode],
    ['Sha256Hex', Sha256Hex],
    ['IsoDate', IsoDate],
    ['Timestamp', Timestamp],
    ['TimeZone', TimeZone],
    ['label', label(100)],
    ['Note', Note],
  ];
  for (const [name, schema] of cases) {
    it(`${name}: no pattern, refinement, or normalisation runs on oversized input`, () => {
      const test = vi.spyOn(RegExp.prototype, 'test');
      const normalize = vi.spyOn(String.prototype, 'normalize');
      expectOnlyTooBig(schema, longText);
      expect(hugeCalls(test)).toBe(0);
      expect(hugeCalls(normalize)).toBe(0);
    });
  }

  it('bounds the note at 2000 characters', () => {
    expect(Note.safeParse('a'.repeat(MAX_NOTE_LENGTH)).success).toBe(true);
    expectOnlyTooBig(Note, 'a'.repeat(MAX_NOTE_LENGTH + 1));
  });

  it('bounds response text: group name and error message', () => {
    expectOnlyTooBig(
      GroupResponse,
      {
        id: ids.group,
        name: 'n'.repeat(MAX_GROUP_NAME_LENGTH + 1),
        base_currency: 'EUR',
        time_zone: 'UTC',
        head_seq: 0,
        pin_set: false,
      },
      ['name'],
    );
    expectOnlyTooBig(
      PushRejectedResponse,
      {
        error: { code: 'events_rejected', message: 'm'.repeat(MAX_ERROR_MESSAGE_LENGTH + 1) },
        results: [],
        head_seq: 0,
      },
      ['error', 'message'],
    );
  });
});

describe('every list has an item bound that aborts before items are parsed', () => {
  const members = (n: number) => Array.from({ length: n }, () => newId());

  it('split participants of every method', () => {
    const over = members(MAX_MEMBERS_PER_GROUP + 1);
    const methods = {
      equal: over.map((member_id) => ({ member_id })),
      exact: over.map((member_id) => ({ member_id, amount: 1 })),
      percent: over.map((member_id) => ({ member_id, basis_points: 1 })),
      weight: over.map((member_id) => ({ member_id, thousandths: 1 })),
    };
    for (const [method, participants] of Object.entries(methods)) {
      expectOnlyTooBig(Split, { method, inputs: { participants } }, ['inputs', 'participants']);
    }
    const ok = members(MAX_MEMBERS_PER_GROUP).map((member_id) => ({ member_id }));
    expect(Split.safeParse({ method: 'equal', inputs: { participants: ok } }).success).toBe(true);
  });

  it('item split lines and assignees', () => {
    const line = { item_id: newId(), price: 1, assignees: [{ member_id: ids.ana }] };
    const base = { discount: 0, tax: 0, tax_included: true, tip: 0 };
    expectOnlyTooBig(
      ItemSplitInputs,
      { ...base, items: Array.from({ length: MAX_RECEIPT_ITEMS + 1 }, () => line) },
      ['items'],
    );
    const crowded = {
      ...line,
      assignees: members(MAX_MEMBERS_PER_GROUP + 1).map((member_id) => ({ member_id })),
    };
    expectOnlyTooBig(ItemSplitInputs, { ...base, items: [crowded] }, ['items', 0, 'assignees']);
  });

  it('item assignment rows of one event', () => {
    const item = newId();
    const rows = members(MAX_ITEM_ASSIGNMENTS_PER_EVENT + 1).map((member_id) => ({
      item_id: item,
      member_id,
      weight: 1,
    }));
    expectOnlyTooBig(ExpenseItemsAssignedPayload, { assignments: rows }, ['assignments']);
    expect(
      ExpenseItemsAssignedPayload.safeParse({ assignments: rows.slice(1) }).error?.issues ?? [],
    ).toEqual([]);
  });

  it('expense payers, shares, item rows, and assignee IDs', () => {
    const lines = members(MAX_MEMBERS_PER_GROUP + 1).map((member_id) => ({
      member_id,
      amount: 0,
      base_amount: 0,
    }));
    expectOnlyTooBig(ExpenseCreatedPayload, { ...expenseState, payers: lines }, ['payers']);
    expectOnlyTooBig(ExpenseCreatedPayload, { ...expenseState, shares: lines }, ['shares']);
    const row = { id: newId(), kind: 'item', label: 'x', amount: 1, assignee_ids: [] };
    expectOnlyTooBig(
      ExpenseItems,
      Array.from({ length: MAX_EXPENSE_ITEM_ROWS + 1 }, () => row),
    );
    expectOnlyTooBig(
      ExpenseItems,
      [{ ...row, assignee_ids: members(MAX_MEMBERS_PER_GROUP + 1) }],
      [0, 'assignee_ids'],
    );
  });

  it('rate confirmation lines', () => {
    const over = members(MAX_MEMBERS_PER_GROUP + 1).map((member_id) =>
      BaseAmountLine.parse({ member_id, base_amount: 0 }),
    );
    const ok = [{ member_id: ids.ana, base_amount: 1 }];
    const body = { rate: '1', base_amount: 1, payers: ok, shares: ok };
    expectOnlyTooBig(ExpenseRateConfirmedPayload, { ...body, payers: over }, ['payers']);
    expectOnlyTooBig(ExpenseRateConfirmedPayload, { ...body, shares: over }, ['shares']);
  });

  it('member periods and payment handles', () => {
    const period = { join_date: '2026-01-01', leave_date: null };
    expectOnlyTooBig(
      MemberPeriods,
      Array.from({ length: MAX_MEMBER_PERIODS + 1 }, () => period),
    );
    expectOnlyTooBig(
      PaymentHandles,
      Array.from({ length: MAX_PAYMENT_HANDLES + 1 }, (_, i) => ({
        provider: 'monzo',
        value: 'x',
        label: `a${i}`,
      })),
    );
    expect(
      MemberAddedPayload.safeParse({ name: 'Ana', periods: [period], payment_handles: [] }).success,
    ).toBe(true);
  });

  it('sync and create bodies', () => {
    const result = {
      id: newId(),
      status: 'inserted',
      seq: 1,
      conflict: false,
      code: null,
      reason: null,
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    };
    expectOnlyTooBig(
      PushResponse,
      { results: Array.from({ length: MAX_PUSH_EVENTS + 1 }, () => result), head_seq: 1 },
      ['results'],
    );
    expectOnlyTooBig(
      PushRejectedResponse,
      {
        error: { code: 'events_rejected', message: 'x' },
        results: Array.from({ length: MAX_PUSH_EVENTS + 1 }, () => result),
        head_seq: 1,
      },
      ['results'],
    );
    expectOnlyTooBig(
      CreateGroupResponse,
      {
        group_id: ids.group,
        head_seq: 1,
        results: Array.from({ length: MAX_INITIAL_MEMBERS + 2 }, () => result),
      },
      ['results'],
    );
    expectOnlyTooBig(
      PullResponse,
      {
        events: Array.from({ length: MAX_PULL_LIMIT + 1 }, () => ({})),
        next: 0,
        has_more: false,
        head_seq: 0,
      },
      ['events'],
    );
  });
});

describe('import and rate check bounds (M4 security review)', () => {
  it('keeps the byte cap of a batch below the largest batch in commit units', () => {
    expect(l.DEFAULT_MAX_BATCH_BYTES / l.BATCH_COMMIT_UNIT_BYTES).toBeLessThan(
      l.MAX_IMPORT_BATCH_EVENTS,
    );
    expect(l.DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH).toBeLessThanOrEqual(l.MAX_PUSH_EVENTS);
    expect(l.DEFAULT_OPEN_BATCH_MAX_AGE_DAYS).toBeLessThanOrEqual(l.MAX_OPEN_BATCH_MAX_AGE_DAYS);
    expect(l.RATE_FINAL_SEARCH_DAYS).toBeGreaterThan(l.MAX_RATE_LOOKBACK_DAYS);
    expect(l.DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT).toBeLessThanOrEqual(100);
  });
});

describe('receipt size bound (M5 security review, U1)', () => {
  it('keeps the assignee entries of a receipt far below what the schema lets a split hold', () => {
    // Every honest tap fits: one event of rows, and a busy receipt of 50 lines and 10 members.
    expect(l.MAX_RECEIPT_ASSIGNEE_ENTRIES).toBeGreaterThanOrEqual(l.MAX_ITEM_ASSIGNMENTS_PER_EVENT);
    expect(l.MAX_RECEIPT_ASSIGNEE_ENTRIES).toBeGreaterThanOrEqual(50 * 10);
    // The schema alone allows 200 lines of 200 members: the cap is what bounds the work.
    expect(l.MAX_RECEIPT_ASSIGNEE_ENTRIES * 10).toBeLessThanOrEqual(
      l.MAX_RECEIPT_ITEMS * l.MAX_MEMBERS_PER_GROUP,
    );
  });
});

describe('stored event byte count (shared by the API and the import wizard)', () => {
  it('holds the ratio and the row overhead that the server counts with', () => {
    expect(l.PAYLOAD_STORAGE_RATIO).toEqual([4, 3]);
    expect(l.EVENT_ROW_OVERHEAD_BYTES).toBe(400);
  });
});

describe('receipt pictures (02 Architecture 13.5)', () => {
  it('records at most as many pictures as an expense holds attachments', async () => {
    const { MAX_RECEIPT_PICTURES, MAX_ATTACHMENTS_PER_OWNER } = await import('../src/index');
    expect(MAX_RECEIPT_PICTURES).toBe(MAX_ATTACHMENTS_PER_OWNER);
  });
});
