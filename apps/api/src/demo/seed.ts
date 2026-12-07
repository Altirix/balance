import {
  buildReceiptExpense,
  computeShares,
  convertExpenseLines,
  validateExpenseInvariants,
} from '@balance/core';
import {
  categoryById,
  ClientEvent,
  ExpenseCreatedPayload,
  isSeedCategory,
  newId,
  type CategoryId,
  type ItemId,
  type MemberId,
} from '@balance/schema';
import { localDate } from '../routes/groups';
import {
  DEMO_RECEIPT_LABELS,
  DEMO_SEED,
  type DemoEqualExpense,
  type DemoItemExpense,
  type DemoMember,
} from './seed-data';

/** Device ID of the demo seed events. A fixed label, like the operator tool's. */
export const DEMO_SEED_DEVICE_ID = 'demo-seed';

/** Event schema version of the seed events: the version the app writes. */
const SCHEMA_VERSION = 1;

const DAY_MS = 86_400_000;

/** The first events of a new demo group: `group.created` and the rest, in log order. */
export interface DemoSeedEvents {
  groupCreated: ClientEvent;
  followUp: ClientEvent[];
}

/** Thrown when the seed data breaks a rule. A test runs the seed, so this never reaches a user. */
export class DemoSeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DemoSeedError';
  }
}

/**
 * Builds the events of a fresh demo group from `DEMO_SEED`, dated relative to `now`, with new IDs.
 * Each payload is checked with the event schema and the expense invariants of core here, and the
 * server checks the whole log again when it stores it.
 */
export function buildDemoSeed(now: Date): DemoSeedEvents {
  const { group } = DEMO_SEED;
  const groupId = newId();
  const memberIds = new Map<DemoMember, MemberId>(
    DEMO_SEED.members.map((name) => [name, newId() as MemberId]),
  );
  const member = (name: DemoMember): MemberId => memberIds.get(name) as MemberId;
  const creator = member(DEMO_SEED.members[0]);
  const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY_MS);
  const dateOf = (days: number): string => localDate(group.timeZone, daysAgo(days));
  const event = (
    body: { type: string; entity_type: string; payload: unknown },
    entityId: string,
    author: MemberId,
    days: number,
  ): ClientEvent =>
    ClientEvent.parse({
      id: newId(),
      group_id: groupId,
      entity_id: entityId,
      base_version: 0,
      author_kind: 'member',
      author_member_id: author,
      device_id: DEMO_SEED_DEVICE_ID,
      batch_id: null,
      client_ts: daysAgo(days).toISOString(),
      schema_version: SCHEMA_VERSION,
      ...body,
    });

  const customCategories = new Map<string, CategoryId>(
    DEMO_SEED.categories.map((c) => [c.key, newId() as CategoryId]),
  );
  const categoryOf = (key: string): CategoryId => {
    const custom = customCategories.get(key);
    if (custom !== undefined) return custom;
    if (!isSeedCategory(key)) throw new DemoSeedError(`unknown category ${key}`);
    return categoryById(key).entityId as CategoryId;
  };

  const groupCreated = event(
    {
      type: 'group.created',
      entity_type: 'group',
      payload: { name: group.name, base_currency: group.currency, time_zone: group.timeZone },
    },
    groupId,
    creator,
    DEMO_SEED.joinedDaysAgo,
  );
  const followUp: ClientEvent[] = DEMO_SEED.members.map((name) =>
    event(
      {
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name,
          periods: [{ join_date: dateOf(DEMO_SEED.joinedDaysAgo), leave_date: null }],
          payment_handles: [],
        },
      },
      member(name),
      creator,
      DEMO_SEED.joinedDaysAgo,
    ),
  );
  for (const c of DEMO_SEED.categories) {
    followUp.push(
      event(
        {
          type: 'category.created',
          entity_type: 'category',
          payload: { name: c.name, icon: c.icon },
        },
        categoryOf(c.key),
        creator,
        DEMO_SEED.joinedDaysAgo,
      ),
    );
  }
  const context = { memberIds: [...memberIds.values()] };
  for (const e of DEMO_SEED.expenses as readonly (DemoEqualExpense | DemoItemExpense)[]) {
    const payload =
      e.kind === 'equal'
        ? equalExpense(e, member, categoryOf(e.category), dateOf(e.daysAgo), context)
        : itemExpense(e, member, categoryOf(e.category), dateOf(e.daysAgo));
    followUp.push(
      event(
        { type: 'expense.created', entity_type: 'expense', payload },
        newId(),
        member(e.paidBy),
        e.daysAgo,
      ),
    );
  }
  for (const s of DEMO_SEED.settlements) {
    followUp.push(
      event(
        {
          type: 'settlement.created',
          entity_type: 'settlement',
          payload: {
            from_member_id: member(s.from),
            to_member_id: member(s.to),
            amount: s.amount,
            currency: group.currency,
            rate: '1',
            base_amount: s.amount,
            settled_date: dateOf(s.daysAgo),
            method: 'manual',
            note: null,
          },
        },
        newId(),
        member(s.from),
        s.daysAgo,
      ),
    );
  }
  return { groupCreated, followUp };
}

/** Checks a built expense with the schema and the invariants of core, as the app does. */
function checked(candidate: unknown): ExpenseCreatedPayload {
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) throw new DemoSeedError(parsed.error.message);
  const violations = validateExpenseInvariants(parsed.data, {
    baseCurrency: DEMO_SEED.group.currency,
  });
  const first = violations[0];
  if (first !== undefined) throw new DemoSeedError(`${first.invariant} ${first.message}`);
  return parsed.data;
}

/** An equal split, in the group currency or with a manual rate, like the expense form saves. */
function equalExpense(
  e: DemoEqualExpense,
  member: (name: DemoMember) => MemberId,
  categoryId: CategoryId,
  date: string,
  context: { memberIds: MemberId[] },
): ExpenseCreatedPayload {
  const among = e.among ?? DEMO_SEED.members;
  const split = {
    method: 'equal' as const,
    inputs: { participants: among.map((name) => ({ member_id: member(name) })) },
  };
  const currency = e.currency ?? DEMO_SEED.group.currency;
  const rate = e.rate ?? '1';
  const payers = [{ member_id: member(e.paidBy), amount: e.amount }];
  const shares = computeShares(e.amount, split, context);
  const converted = convertExpenseLines({
    amount: e.amount,
    currency,
    baseCurrency: DEMO_SEED.group.currency,
    rate,
    payers,
    shares,
  });
  return checked({
    title: e.title,
    expense_date: date,
    category_id: categoryId,
    amount: e.amount,
    currency,
    rate,
    rate_source: e.currency === undefined ? 'provider' : 'manual',
    base_amount: converted.base_amount,
    payers: converted.payers,
    split,
    shares: converted.shares,
    items: [],
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
  });
}

/** An item split with a service charge, built by the receipt builder of core like a scan save. */
function itemExpense(
  e: DemoItemExpense,
  member: (name: DemoMember) => MemberId,
  categoryId: CategoryId,
  date: string,
): ExpenseCreatedPayload {
  const lines = e.lines.map((l) => ({
    item_id: newId() as ItemId,
    name: l.name,
    quantity: null,
    price: l.price,
    assignees: (l.for ?? DEMO_SEED.members).map((name) => ({ member_id: member(name), weight: 1 })),
  }));
  const total = lines.reduce((sum, l) => sum + l.price, 0) + e.service;
  return checked(
    buildReceiptExpense(
      {
        currency: DEMO_SEED.group.currency,
        lines,
        discount: 0,
        tax: 0,
        tax_included: true,
        service: e.service,
        tip: 0,
        statedTotal: total,
      },
      {
        title: e.title,
        expenseDate: date,
        categoryId,
        payers: member(e.paidBy),
        baseCurrency: DEMO_SEED.group.currency,
        labels: DEMO_RECEIPT_LABELS,
        newItemId: newId,
      },
    ),
  );
}
