import { newId } from '../src/index';

/** Fixed IDs for test samples. */
export const ids = {
  group: newId(),
  ana: newId(),
  ben: newId(),
  expense: newId(),
  item1: newId(),
  item2: newId(),
  category: newId(),
  preset: newId(),
  recurring: newId(),
  event: newId(),
  batch: newId(),
};

/** Valid expense state payload. */
export const expenseState = {
  title: 'Groceries',
  expense_date: '2026-01-05',
  category_id: ids.category,
  amount: 3001,
  currency: 'EUR',
  rate: '1',
  rate_source: 'provider',
  base_amount: 3001,
  payers: [{ member_id: ids.ana, amount: 3001, base_amount: 3001 }],
  split: {
    method: 'equal',
    inputs: { participants: [{ member_id: ids.ana }, { member_id: ids.ben }] },
  },
  shares: [
    { member_id: ids.ana, amount: 1501, base_amount: 1501 },
    { member_id: ids.ben, amount: 1500, base_amount: 1500 },
  ],
  items: [],
  preset_id: null,
  recurring_bill_id: null,
  occurrence_date: null,
  note: null,
};

/** Valid refund: negative amount, payer and shares all 0 or negative. */
export const refundState = {
  ...expenseState,
  title: 'Refund',
  amount: -3001,
  base_amount: -3001,
  payers: [{ member_id: ids.ana, amount: -3001, base_amount: -3001 }],
  shares: [
    { member_id: ids.ana, amount: -1501, base_amount: -1501 },
    { member_id: ids.ben, amount: -1500, base_amount: -1500 },
  ],
};

/** Valid comment. */
const comment = {
  expense_id: ids.expense,
  member_id: ids.ana,
  written_at: '2026-10-26T18:00:00.000Z',
  text: 'Was this the big shop?',
};

/** Valid settlement state payload. */
const settlementState = {
  from_member_id: ids.ben,
  to_member_id: ids.ana,
  amount: 1000,
  currency: 'EUR',
  rate: '1',
  base_amount: 1000,
  settled_date: '2026-01-06',
  method: 'manual',
  note: null,
};

/** Valid recurring bill state payload. */
const recurringState = {
  title: 'Rent',
  amount: 150000,
  currency: 'GBP',
  payer_member_id: ids.ana,
  preset_id: ids.preset,
  split: null,
  category_id: ids.category,
  frequency: 'monthly',
  anchor_date: '2027-01-31',
  day_of_month: 31,
  end_date: null,
  pro_rata: true,
};

/** Valid preset state payload. */
const presetState = {
  name: 'Rent 60/40',
  split: {
    method: 'percent',
    inputs: {
      participants: [
        { member_id: ids.ana, basis_points: 6000 },
        { member_id: ids.ben, basis_points: 4000 },
      ],
    },
  },
};

/** One valid and at least one invalid sample per event type. */
export const samples: Record<string, { entity_type: string; valid: unknown; invalid: unknown[] }> =
  {
    'group.created': {
      entity_type: 'group',
      valid: { name: 'Flat 3', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
      invalid: [
        { name: 'Flat 3', base_currency: 'eur', time_zone: 'Europe/Berlin' },
        { name: '', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
      ],
    },
    'group.updated': {
      entity_type: 'group',
      valid: { name: 'Flat 4', time_zone: 'UTC' },
      invalid: [{ name: 'Flat 4', time_zone: 'UTC', base_currency: 'GBP' }],
    },
    'member.added': {
      entity_type: 'member',
      valid: {
        name: 'Ana',
        periods: [{ join_date: '2026-01-01', leave_date: null }],
        payment_handles: [{ provider: 'monzo', value: 'ana' }],
      },
      invalid: [
        { name: 'Ana', periods: [], payment_handles: [] },
        {
          name: 'Ana',
          periods: [{ join_date: '2026-02-01', leave_date: '2026-01-01' }],
          payment_handles: [],
        },
      ],
    },
    'member.updated': {
      entity_type: 'member',
      valid: { name: 'Ana B', payment_handles: [] },
      invalid: [
        {
          name: 'Ana',
          payment_handles: [
            { provider: 'venmo', value: 'a' },
            { provider: 'venmo', value: 'b' },
          ],
        },
      ],
    },
    'member.period_changed': {
      entity_type: 'member',
      valid: { periods: [{ join_date: '2026-01-01', leave_date: '2026-06-30' }] },
      invalid: [{ periods: [{ join_date: '2026-13-01', leave_date: null }] }],
    },
    'member.archived': {
      entity_type: 'member',
      valid: { reason: 'manual' },
      invalid: [{ reason: 'deleted' }],
    },
    'member.restored': { entity_type: 'member', valid: {}, invalid: [null] },
    'expense.created': {
      entity_type: 'expense',
      valid: expenseState,
      invalid: [
        { ...expenseState, amount: 0 },
        {
          ...expenseState,
          payers: [{ member_id: ids.ana, amount: 3001, base_amount: 3001 }],
          shares: [
            { member_id: ids.ana, amount: 3101, base_amount: 3101 },
            { member_id: ids.ben, amount: -100, base_amount: -100 },
          ],
        },
        { ...expenseState, amount: 30.01 },
        { ...expenseState, rate: 1 },
        { ...expenseState, recurring_bill_id: ids.recurring },
      ],
    },
    'expense.updated': {
      entity_type: 'expense',
      valid: refundState,
      invalid: [
        { ...expenseState, payers: [] },
        { ...refundState, amount: 0 },
        { ...refundState, payers: [{ member_id: ids.ana, amount: 3001, base_amount: 3001 }] },
      ],
    },
    'expense.rate_confirmed': {
      entity_type: 'expense',
      valid: {
        rate: '0.8571',
        rate_date: '2026-01-05',
        base_amount: 8571,
        payers: [{ member_id: ids.ana, base_amount: 8571 }],
        shares: [{ member_id: ids.ana, base_amount: 8571 }],
      },
      invalid: [
        {
          rate: '0.8571',
          rate_date: '2026-1-5',
          base_amount: 8571,
          payers: [{ member_id: ids.ana, base_amount: 8571 }],
          shares: [{ member_id: ids.ana, base_amount: 8571 }],
        },
        {
          rate: '0.85712345678',
          base_amount: 8571,
          payers: [{ member_id: ids.ana, base_amount: 8571 }],
          shares: [{ member_id: ids.ana, base_amount: 8571 }],
        },
      ],
    },
    'expense.deleted': { entity_type: 'expense', valid: {}, invalid: [{ reason: 'x' }] },
    'expense.restored': { entity_type: 'expense', valid: {}, invalid: [null] },
    'expense.items_assigned': {
      entity_type: 'expense',
      valid: {
        assignments: [
          { item_id: ids.item1, member_id: ids.ana, weight: 1 },
          { item_id: ids.item1, member_id: ids.ben, weight: 0 },
          { item_id: ids.item2, member_id: ids.ana, weight: 2 },
        ],
      },
      invalid: [
        { assignments: [] },
        { assignments: [{ item_id: ids.item1, member_id: ids.ana, weight: -1 }] },
        { assignments: [{ item_id: ids.item1, member_id: ids.ana }] },
        {
          assignments: [
            { item_id: ids.item1, member_id: ids.ana, weight: 1 },
            { item_id: ids.item1, member_id: ids.ana, weight: 0 },
          ],
        },
      ],
    },
    'settlement.created': {
      entity_type: 'settlement',
      valid: settlementState,
      invalid: [
        { ...settlementState, amount: 0 },
        { ...settlementState, to_member_id: ids.ben },
      ],
    },
    'settlement.updated': {
      entity_type: 'settlement',
      valid: { ...settlementState, amount: 500, method: 'revolut' },
      invalid: [{ ...settlementState, amount: -5 }],
    },
    'settlement.rate_confirmed': {
      entity_type: 'settlement',
      valid: { rate: '0.8571', rate_date: '2026-01-05', base_amount: 857 },
      invalid: [
        { rate: '0.8571', base_amount: 0 },
        { rate: '0.8571', base_amount: 857, rate_source: 'provider' },
      ],
    },
    'settlement.deleted': { entity_type: 'settlement', valid: {}, invalid: [{ x: 1 }] },
    'settlement.restored': { entity_type: 'settlement', valid: {}, invalid: ['none'] },
    'preset.created': {
      entity_type: 'preset',
      valid: presetState,
      invalid: [
        {
          name: 'Equal',
          split: { method: 'equal', inputs: { participants: [{ member_id: ids.ana }] } },
        },
      ],
    },
    'preset.updated': {
      entity_type: 'preset',
      valid: {
        name: 'Weights',
        split: {
          method: 'weight',
          inputs: { participants: [{ member_id: ids.ana, thousandths: 1500 }] },
        },
      },
      invalid: [
        {
          name: 'Bad',
          split: {
            method: 'percent',
            inputs: { participants: [{ member_id: ids.ana, basis_points: 10001 }] },
          },
        },
      ],
    },
    'preset.deleted': { entity_type: 'preset', valid: {}, invalid: [{ a: 1 }] },
    'recurring.created': {
      entity_type: 'recurring',
      valid: recurringState,
      invalid: [
        { ...recurringState, split: expenseState.split },
        { ...recurringState, preset_id: null },
        { ...recurringState, day_of_month: 32 },
      ],
    },
    'recurring.updated': {
      entity_type: 'recurring',
      valid: { ...recurringState, preset_id: null, split: expenseState.split, frequency: 'weekly' },
      invalid: [{ ...recurringState, frequency: 'hourly' }],
    },
    'recurring.paused': { entity_type: 'recurring', valid: {}, invalid: [{ b: 2 }] },
    'recurring.resumed': {
      entity_type: 'recurring',
      valid: { resume_from: '2027-03-01' },
      invalid: [{ resume_from: '2027-03-01T00:00:00Z' }],
    },
    'recurring.deleted': { entity_type: 'recurring', valid: {}, invalid: [{ c: 3 }] },
    'category.created': {
      entity_type: 'category',
      valid: { name: 'Pets', icon: 'paw' },
      invalid: [{ name: 'Pets\u0007', icon: 'paw' }],
    },
    'category.updated': {
      entity_type: 'category',
      valid: { name: 'Pet care', icon: 'paw' },
      invalid: [{ name: 'Pet care' }],
    },
    'category.archived': { entity_type: 'category', valid: {}, invalid: [{ d: 4 }] },
    'budget.set': {
      entity_type: 'budget',
      valid: { category_id: null, amount: 80_000 },
      invalid: [
        { category_id: null, amount: 0 },
        { category_id: null, amount: 12.5 },
        { category_id: 'food', amount: 80_000 },
        { amount: 80_000 },
      ],
    },
    'budget.cleared': { entity_type: 'budget', valid: {}, invalid: [{ amount: 1 }] },
    'item_name.set': {
      entity_type: 'item_name',
      valid: { printed_name: 'KS TWL 12PK', name: 'Paper towels' },
      invalid: [
        { printed_name: '', name: 'Paper towels' },
        { printed_name: 'KS TWL 12PK', name: '' },
        { printed_name: 'KS TWL 12PK', name: 'x'.repeat(201) },
        { name: 'Paper towels' },
      ],
    },
    'item_name.cleared': { entity_type: 'item_name', valid: {}, invalid: [{ name: 'x' }] },
    'comment.added': {
      entity_type: 'comment',
      valid: comment,
      invalid: [
        { ...comment, text: '' },
        { ...comment, text: '   ' },
        { ...comment, text: 'x'.repeat(2001) },
        { ...comment, written_at: 'yesterday' },
        { ...comment, expense_id: undefined },
      ],
    },
    'comment.removed': { entity_type: 'comment', valid: {}, invalid: [{ text: 'x' }] },
    'attachment.added': {
      entity_type: 'attachment',
      valid: {
        owner_type: 'expense',
        owner_id: ids.expense,
        mime: 'image/webp',
        bytes: 120_000,
        width: 1600,
        height: 1200,
        sha256: 'a'.repeat(64),
      },
      invalid: [
        {
          owner_type: 'expense',
          owner_id: ids.expense,
          mime: 'image/png',
          bytes: 120_000,
          width: 1600,
          height: 1200,
          sha256: 'a'.repeat(64),
        },
        {
          owner_type: 'member',
          owner_id: ids.expense,
          mime: 'image/webp',
          bytes: 3_000_000,
          width: 1600,
          height: 1200,
          sha256: 'a'.repeat(64),
        },
      ],
    },
    'attachment.removed': { entity_type: 'attachment', valid: {}, invalid: [{ e: 5 }] },
    'import.committed': {
      entity_type: 'batch',
      valid: { source: 'splitwise', file_sha256: 'b'.repeat(64), event_count: 52 },
      invalid: [{ source: 'tricount', file_sha256: 'b'.repeat(64), event_count: 52 }],
    },
    'entity.rolled_back': {
      entity_type: 'expense',
      valid: { target_event_id: ids.event },
      invalid: [{ target_event_id: '00000000-0000-4000-8000-000000000000' }],
    },
    'batch.rolled_back': {
      entity_type: 'batch',
      valid: { target_batch_id: ids.batch },
      invalid: [{ target_batch_id: 'not-a-uuid' }],
    },
  };
