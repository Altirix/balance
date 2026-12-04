import {
  StoredEvent,
  type ClientEvent,
  type EntityType,
  type EventBody,
  type EventType,
  type ExpenseCreatedPayload,
  type ItemId,
  type MemberId,
  type MemberPeriod,
  type SettlementCreatedPayload,
  type Split,
} from '@balance/schema';
import fc from 'fast-check';
import {
  allocate,
  applyEvent,
  compareMemberIds,
  computeBalances,
  computeShares,
  currentEntityVersion,
  project,
  stampEvent,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';
import { GROUP_ID, KIND, uid } from '../projection/builders';
import { dayToIso } from './arbitraries';

/** Base currency of every generated group. */
export const BASE_CURRENCY = 'EUR';
/** Foreign currency of generated expenses and settlements. The rate is a whole number. */
export const FOREIGN_CURRENCY = 'USD';

const SERVER_TS = '2026-01-02T00:00:00.000Z';
const CATEGORY_ID = uid(KIND.entity, 9999);
const INITIAL_FRESH = 500_000;
const RESUMED_FRESH = 5_000_000;

/** Split methods of the plan. */
export type MethodName = 'equal' | 'exact' | 'percent' | 'weight' | 'item';

/** One receipt line of an item split, as picks. */
export interface ItemSpec {
  readonly price: number;
  readonly who: readonly number[];
  readonly weights: readonly number[];
}

/**
 * Recipe for one expense. Every field is plain data, so a failing case is easy to read.
 * Picks are numbers that the builder reduces modulo a list size.
 */
export interface ExpenseSpec {
  readonly method: MethodName;
  /** Size of the expense in minor units, above 0. Item splits compute their own total. */
  readonly amount: number;
  readonly refund: boolean;
  /** 1 is the base currency. 2 and 3 are the foreign currency at that whole rate. */
  readonly rate: number;
  readonly provisional: boolean;
  /** Days since 2020-01-01. */
  readonly day: number;
  /** True: any member may take part. False: only members active on the day (section 6.2). */
  readonly manual: boolean;
  readonly everyone: boolean;
  readonly payers: readonly number[];
  readonly payerWeights: readonly number[];
  readonly parts: readonly number[];
  readonly weights: readonly number[];
  readonly items: readonly ItemSpec[];
  readonly discount: number;
  readonly tax: number;
  readonly tip: number;
  readonly taxIncluded: boolean;
}

/** Recipe for one settlement. */
export interface SettleSpec {
  /** True: a part of what a debtor owes a creditor. Falls back to `any` if nobody owes. */
  readonly partial: boolean;
  readonly from: number;
  readonly to: number;
  readonly amount: number;
  /** Percent of the smaller of the two balances, 1 to 100. */
  readonly frac: number;
  readonly rate: number;
  readonly day: number;
}

/** One step of a history. The interpreter maps it to a valid event, or skips it. */
export type HistoryStep =
  | { readonly kind: 'expense'; readonly spec: ExpenseSpec }
  | {
      readonly kind: 'expenseUpdate';
      readonly pick: number;
      readonly spec: ExpenseSpec;
      readonly stale: boolean;
    }
  | { readonly kind: 'expenseDelete'; readonly pick: number; readonly stale: boolean }
  | { readonly kind: 'expenseRestore'; readonly pick: number }
  | { readonly kind: 'confirmRate'; readonly pick: number; readonly rate: number }
  | { readonly kind: 'settle'; readonly spec: SettleSpec }
  | {
      readonly kind: 'settleUpdate';
      readonly pick: number;
      readonly spec: SettleSpec;
      readonly stale: boolean;
    }
  | { readonly kind: 'settleDelete'; readonly pick: number }
  | { readonly kind: 'settleRestore'; readonly pick: number }
  | {
      readonly kind: 'rollback';
      readonly entity: 'expense' | 'settlement';
      readonly pick: number;
      readonly version: number;
    }
  | { readonly kind: 'member'; readonly join: number; readonly len: number | null }
  | { readonly kind: 'leave'; readonly pick: number; readonly len: number | null }
  | { readonly kind: 'archive'; readonly pick: number };

/** A member of the starting roster. Days count from 2020-01-01. */
export interface MemberSpec {
  /** Unique key. It becomes the member ID, so it also sets the canonical order. */
  readonly key: number;
  readonly join: number;
  /** Days from join to leave, or null for an open period. */
  readonly len: number | null;
  /** Optional second period after a gap. */
  readonly second: { readonly gap: number; readonly len: number | null } | null;
}

/** Everything that decides a history. */
export interface HistoryPlan {
  readonly members: readonly MemberSpec[];
  readonly steps: readonly HistoryStep[];
}

/** A stored event log of one group, with its final projection. */
export interface GroupHistory {
  readonly plan: HistoryPlan;
  readonly events: readonly StoredEvent[];
  readonly state: ProjectionState;
  /** Member IDs in canonical order (G5). */
  readonly memberIds: readonly string[];
}

/** An event that the interpreter chose. The builder adds the envelope. */
export interface PlannedEvent {
  readonly entityId: string;
  readonly body: EventBody;
  /** True: the base version is one behind, so the stored event has the conflict flag. */
  readonly stale: boolean;
}

/** Makes a fresh ID of one kind. */
export type FreshId = (kind: number) => string;

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('history builder: missing value');
  return value;
}

function at<T>(items: readonly T[], index: number): T {
  return must(items[index]);
}

function noNegativeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/** Member ID for a roster key. */
export function memberIdOf(key: number): string {
  return uid(KIND.member, key);
}

export function eventOf(type: EventType, entityType: EntityType, payload: object): EventBody {
  return { type, entity_type: entityType, payload } as EventBody;
}

/** Member IDs of a state in canonical order. */
export function canonicalMemberIds(state: ProjectionState): string[] {
  return Object.keys(state.members).sort(compareMemberIds);
}

function isActiveOn(periods: readonly MemberPeriod[], iso: string): boolean {
  return periods.some((p) => p.join_date <= iso && (p.leave_date === null || iso <= p.leave_date));
}

/** Member IDs that are active on a day (section 6.1), in canonical order. */
export function activeMemberIds(state: ProjectionState, day: number): string[] {
  const iso = dayToIso(day);
  return canonicalMemberIds(state).filter((id) =>
    isActiveOn(must(state.members[id]).data.periods, iso),
  );
}

function pickUnique(pool: readonly string[], picks: readonly number[]): string[] {
  const out: string[] = [];
  for (const p of picks) {
    const id = at(pool, p % pool.length);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function positiveWeights(n: number, raw: readonly number[]): number[] {
  const ws = Array.from({ length: n }, (_, i) => raw[i % raw.length] ?? 1);
  if (!ws.some((w) => w > 0)) ws[0] = 1;
  return ws;
}

/** An expense payload with the members that the date rule chose. */
export interface BuiltExpense {
  readonly payload: ExpenseCreatedPayload;
  /** Members of the pool that the split drew from. */
  readonly pool: readonly string[];
}

function itemSplit(
  spec: ExpenseSpec,
  ids: readonly string[],
  fresh: FreshId,
): { split: Split; total: number; rows: ExpenseCreatedPayload['items'] } {
  const items = spec.items.map((it, i) => {
    const who = pickUnique(ids, it.who);
    return {
      item_id: fresh(KIND.item) as ItemId,
      price: i === 0 ? Math.max(1, it.price) : it.price,
      assignees: who.map((id, j) => ({
        member_id: id as MemberId,
        weight: 1 + (at(it.weights, j % it.weights.length) % 4),
      })),
    };
  });
  const itemSum = items.reduce((acc, it) => acc + it.price, 0);
  let discount = Math.min(spec.discount, itemSum);
  const taxAdded = spec.taxIncluded ? 0 : spec.tax;
  if (itemSum - discount + taxAdded + spec.tip <= 0) discount = 0;
  const total = itemSum - discount + taxAdded + spec.tip;
  const rows: ExpenseCreatedPayload['items'] = [
    ...items.map((it) => ({
      id: it.item_id,
      kind: 'item' as const,
      label: 'Item',
      amount: it.price,
      assignee_ids: it.assignees.map((a) => a.member_id),
    })),
    ...(spec.tax > 0
      ? [
          {
            id: fresh(KIND.item) as ItemId,
            kind: 'tax' as const,
            label: 'Tax',
            amount: spec.tax,
            assignee_ids: [],
          },
        ]
      : []),
    ...(spec.tip > 0
      ? [
          {
            id: fresh(KIND.item) as ItemId,
            kind: 'tip' as const,
            label: 'Tip',
            amount: spec.tip,
            assignee_ids: [],
          },
        ]
      : []),
  ];
  const split: Split = {
    method: 'item',
    inputs: { items, discount, tax: spec.tax, tax_included: spec.taxIncluded, tip: spec.tip },
  };
  return { split, total, rows };
}

function plainSplit(spec: ExpenseSpec, total: number, ids: readonly string[]): Split {
  const w = positiveWeights(ids.length, spec.weights);
  const members = ids.map((id) => id as MemberId);
  switch (spec.method) {
    case 'exact': {
      const amounts = allocate(total, ids, w);
      return {
        method: 'exact',
        inputs: {
          participants: members.map((member_id, i) => ({
            member_id,
            amount: noNegativeZero(at(amounts, i)),
          })),
        },
      };
    }
    case 'percent': {
      const bp = allocate(10_000, ids, w);
      return {
        method: 'percent',
        inputs: {
          participants: members.map((member_id, i) => ({ member_id, basis_points: at(bp, i) })),
        },
      };
    }
    case 'weight':
      return {
        method: 'weight',
        inputs: {
          participants: members.map((member_id, i) => ({ member_id, thousandths: at(w, i) })),
        },
      };
    default:
      return {
        method: 'equal',
        inputs: { participants: members.map((member_id) => ({ member_id })) },
      };
  }
}

/**
 * Builds a valid `expense.created` payload from a recipe. Shares come from core `computeShares`.
 * Without `manual`, members are drawn from those active on the date (section 6.2).
 * Item splits ignore `refund` (D31).
 */
export function buildExpense(
  state: ProjectionState,
  spec: ExpenseSpec,
  fresh: FreshId,
): BuiltExpense {
  const all = canonicalMemberIds(state);
  const active = activeMemberIds(state, spec.day);
  const pool = spec.manual || active.length === 0 ? all : active;
  const participants = spec.everyone ? [...pool] : pickUnique(pool, spec.parts);
  const isItem = spec.method === 'item';

  let total = spec.refund ? -spec.amount : spec.amount;
  let split: Split;
  let rows: ExpenseCreatedPayload['items'] = [];
  if (isItem) {
    const built = itemSplit(spec, participants, fresh);
    split = built.split;
    total = built.total;
    rows = built.rows;
  } else {
    split = plainSplit(spec, total, participants);
  }

  const lines = computeShares(total, split, { memberIds: all });
  const payerIds = pickUnique(pool, spec.payers);
  const payerParts = allocate(
    total,
    payerIds,
    payerIds.map((_, i) => 1 + (at(spec.payerWeights, i % spec.payerWeights.length) % 9)),
  );
  const rate = spec.rate;
  const payload = {
    title: 'Expense',
    expense_date: dayToIso(spec.day),
    category_id: CATEGORY_ID,
    amount: total,
    currency: rate === 1 ? BASE_CURRENCY : FOREIGN_CURRENCY,
    rate: String(rate),
    rate_source: rate === 1 || !spec.provisional ? 'manual' : 'provisional',
    base_amount: total * rate,
    payers: payerIds.map((member_id, i) => ({
      member_id,
      amount: noNegativeZero(at(payerParts, i)),
      base_amount: noNegativeZero(at(payerParts, i) * rate),
    })),
    split,
    shares: lines.map((l) => ({
      member_id: l.member_id,
      amount: noNegativeZero(l.amount),
      base_amount: noNegativeZero(l.amount * rate),
    })),
    items: rows,
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
  } as ExpenseCreatedPayload;
  return { payload, pool };
}

/**
 * The refund of an expense: same members and split, negated amounts (section 2.6).
 * Shares come from core `computeShares` for the mirror total, not by negating the old shares.
 * Item splits cannot be refunded (D31). Throws for them.
 */
export function refundPayload(
  data: ExpenseCreatedPayload,
  memberIds: readonly string[],
): ExpenseCreatedPayload {
  const rate = Number(data.rate);
  const total = -data.amount;
  const split: Split =
    data.split.method === 'exact'
      ? {
          method: 'exact',
          inputs: {
            participants: data.split.inputs.participants.map((p) => ({
              ...p,
              amount: noNegativeZero(-p.amount),
            })),
          },
        }
      : data.split;
  const lines = computeShares(total, split, { memberIds });
  return {
    ...data,
    amount: total,
    base_amount: total * rate,
    payers: data.payers.map((p) => ({
      ...p,
      amount: noNegativeZero(-p.amount),
      base_amount: noNegativeZero(-p.base_amount),
    })),
    split,
    shares: lines.map((l) => ({
      member_id: l.member_id,
      amount: noNegativeZero(l.amount),
      base_amount: noNegativeZero(l.amount * rate),
    })),
    items: [],
  };
}

/** Builds a valid `settlement.created` payload from a recipe. */
export function buildSettlement(
  state: ProjectionState,
  spec: SettleSpec,
): SettlementCreatedPayload {
  const all = canonicalMemberIds(state);
  let from = at(all, spec.from % all.length);
  let to = at(all, (spec.from + 1 + (spec.to % (all.length - 1))) % all.length);
  let amount = spec.amount;
  let rate = spec.rate;
  if (spec.partial) {
    const balances = computeBalances(state);
    const debtors = all.filter((id) => (balances.get(id) ?? 0) < 0);
    const creditors = all.filter((id) => (balances.get(id) ?? 0) > 0);
    if (debtors.length > 0 && creditors.length > 0) {
      from = at(debtors, spec.from % debtors.length);
      to = at(creditors, spec.to % creditors.length);
      const room = Math.min(-(balances.get(from) ?? 0), balances.get(to) ?? 0);
      amount = Math.max(1, Math.floor((room * spec.frac) / 100));
      rate = 1;
    }
  }
  return {
    from_member_id: from,
    to_member_id: to,
    amount,
    currency: rate === 1 ? BASE_CURRENCY : FOREIGN_CURRENCY,
    rate: String(rate),
    base_amount: amount * rate,
    settled_date: dayToIso(spec.day),
    method: 'manual',
    note: null,
  } as SettlementCreatedPayload;
}

function lastDirect(state: ProjectionState, id: string, pick: number) {
  const revisions = (state.history[id] ?? []).filter((r) => r.direct);
  return revisions.length === 0 ? undefined : at(revisions, pick % revisions.length);
}

/**
 * Maps one step to an event that is valid in `state`, or undefined when the step has no target.
 * Pure: the same state and step give the same event. `fresh` supplies IDs of new entities.
 */
export function planStep(
  state: ProjectionState,
  step: HistoryStep,
  fresh: FreshId,
): PlannedEvent | undefined {
  const expenseIds = Object.keys(state.expenses);
  const settlementIds = Object.keys(state.settlements);
  const members = canonicalMemberIds(state);
  switch (step.kind) {
    case 'expense':
      return {
        entityId: fresh(KIND.entity),
        body: eventOf('expense.created', 'expense', buildExpense(state, step.spec, fresh).payload),
        stale: false,
      };
    case 'expenseUpdate': {
      if (expenseIds.length === 0) return undefined;
      const id = at(expenseIds, step.pick % expenseIds.length);
      return {
        entityId: id,
        body: eventOf('expense.updated', 'expense', buildExpense(state, step.spec, fresh).payload),
        stale: step.stale,
      };
    }
    case 'expenseDelete':
    case 'expenseRestore': {
      if (expenseIds.length === 0) return undefined;
      const id = at(expenseIds, step.pick % expenseIds.length);
      const type = step.kind === 'expenseDelete' ? 'expense.deleted' : 'expense.restored';
      return {
        entityId: id,
        body: eventOf(type, 'expense', {}),
        stale: step.kind === 'expenseDelete' && step.stale,
      };
    }
    case 'confirmRate': {
      const open = expenseIds.filter(
        (id) => must(state.expenses[id]).data.rate_source === 'provisional',
      );
      if (open.length === 0) return undefined;
      const id = at(open, step.pick % open.length);
      const data = must(state.expenses[id]).data;
      const base = (lines: readonly { member_id: string; amount: number }[]) =>
        lines.map((l) => ({
          member_id: l.member_id,
          base_amount: noNegativeZero(l.amount * step.rate),
        }));
      return {
        entityId: id,
        body: eventOf('expense.rate_confirmed', 'expense', {
          rate: String(step.rate),
          base_amount: data.amount * step.rate,
          payers: base(data.payers),
          shares: base(data.shares),
        }),
        stale: false,
      };
    }
    case 'settle':
      return {
        entityId: fresh(KIND.entity),
        body: eventOf('settlement.created', 'settlement', buildSettlement(state, step.spec)),
        stale: false,
      };
    case 'settleUpdate': {
      const live = settlementIds.filter((id) => !must(state.settlements[id]).deleted);
      if (live.length === 0) return undefined;
      return {
        entityId: at(live, step.pick % live.length),
        body: eventOf('settlement.updated', 'settlement', buildSettlement(state, step.spec)),
        stale: step.stale,
      };
    }
    case 'settleDelete':
    case 'settleRestore': {
      if (settlementIds.length === 0) return undefined;
      const type = step.kind === 'settleDelete' ? 'settlement.deleted' : 'settlement.restored';
      return {
        entityId: at(settlementIds, step.pick % settlementIds.length),
        body: eventOf(type, 'settlement', {}),
        stale: false,
      };
    }
    case 'rollback': {
      const ids = step.entity === 'expense' ? expenseIds : settlementIds;
      if (ids.length === 0) return undefined;
      const id = at(ids, step.pick % ids.length);
      const target = lastDirect(state, id, step.version);
      if (target === undefined) return undefined;
      return {
        entityId: id,
        body: eventOf('entity.rolled_back', step.entity, {
          target_event_id: target.record.lastEventId,
        }),
        stale: false,
      };
    }
    case 'member':
      return {
        entityId: fresh(KIND.member),
        body: eventOf('member.added', 'member', {
          name: 'Late member',
          periods: [periodOf(step.join, step.len)],
          payment_handles: [],
        }),
        stale: false,
      };
    case 'leave': {
      const id = at(members, step.pick % members.length);
      const periods = must(state.members[id]).data.periods;
      const sorted = [...periods].sort((a, b) => (a.join_date < b.join_date ? -1 : 1));
      const last = at(sorted, sorted.length - 1);
      const joinDay = Math.round((Date.parse(last.join_date) - Date.UTC(2020, 0, 1)) / 86_400_000);
      return {
        entityId: id,
        body: eventOf('member.period_changed', 'member', {
          periods: [...sorted.slice(0, -1), periodOf(joinDay, step.len)],
        }),
        stale: false,
      };
    }
    case 'archive':
      return {
        entityId: at(members, step.pick % members.length),
        body: eventOf('member.archived', 'member', { reason: 'manual' }),
        stale: false,
      };
  }
}

function periodOf(join: number, len: number | null): MemberPeriod {
  return { join_date: dayToIso(join), leave_date: len === null ? null : dayToIso(join + len) };
}

/** Options for one appended event. */
export interface AddOptions {
  /** One version behind: the stored event has the conflict flag. */
  readonly stale?: boolean;
}

/**
 * Appends events the way the server does: seq, entity version, base version and conflict flag.
 * Every stored event is parsed with the schema before it is applied.
 */
export class HistoryBuilder {
  state: ProjectionState;
  readonly events: StoredEvent[];
  private counter: number;
  private readonly author: string;

  private constructor(events: StoredEvent[], author: string, counter: number) {
    this.state = project(events, GROUP_ID);
    this.events = events;
    this.author = author;
    this.counter = counter;
  }

  /** Empty log. `author` writes every event. */
  static start(author: string): HistoryBuilder {
    return new HistoryBuilder([], author, INITIAL_FRESH);
  }

  /** Continues an existing log. New IDs do not clash with the ones the log holds. */
  static resume(events: readonly StoredEvent[]): HistoryBuilder {
    const first = events[0];
    const author = first?.author_member_id ?? memberIdOf(1);
    return new HistoryBuilder([...events], author, RESUMED_FRESH);
  }

  /** A new ID for an entity, member or item. */
  fresh: FreshId = (kind) => {
    this.counter += 1;
    return uid(kind, this.counter);
  };

  /** Stamps, validates and applies one event. Returns the stored event. */
  add(entityId: string, body: EventBody, options: AddOptions = {}): StoredEvent {
    const key = {
      type: body.type,
      entity_type: body.entity_type,
      entity_id: entityId,
      batch_id: null,
      base_version: 0,
    } as Parameters<typeof currentEntityVersion>[1];
    const version = currentEntityVersion(this.state, key);
    const baseVersion = body.type.endsWith('.created')
      ? 0
      : options.stale === true
        ? Math.max(0, version - 1)
        : version;
    const client = {
      id: uid(KIND.event, this.events.length + 1),
      group_id: GROUP_ID,
      entity_id: entityId,
      base_version: baseVersion,
      author_kind: 'member',
      author_member_id: this.author,
      device_id: 'deviceAAAA',
      batch_id: null,
      client_ts: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      ...body,
    } as ClientEvent;
    const stored = StoredEvent.parse(
      stampEvent(this.state, client, { seq: this.events.length + 1, serverTs: SERVER_TS }),
    );
    this.state = applyEvent(this.state, stored);
    this.events.push(stored);
    return stored;
  }

  /** Appends a planned event. */
  addPlanned(planned: PlannedEvent): StoredEvent {
    return this.add(planned.entityId, planned.body, { stale: planned.stale });
  }
}

/** Builds the log of a plan: group, members, then every step that has a target. */
export function buildHistory(plan: HistoryPlan): GroupHistory {
  const first = at(plan.members, 0);
  const builder = HistoryBuilder.start(memberIdOf(first.key));
  builder.add(
    GROUP_ID,
    eventOf('group.created', 'group', {
      name: 'Generated group',
      base_currency: BASE_CURRENCY,
      time_zone: 'Europe/Berlin',
    }),
  );
  for (const m of plan.members) {
    const periods = [periodOf(m.join, m.len)];
    if (m.second !== null && m.len !== null) {
      periods.push(periodOf(m.join + m.len + m.second.gap, m.second.len));
    }
    builder.add(
      memberIdOf(m.key),
      eventOf('member.added', 'member', { name: `M${m.key}`, periods, payment_handles: [] }),
    );
  }
  for (const step of plan.steps) {
    const planned = planStep(builder.state, step, builder.fresh);
    if (planned !== undefined) builder.addPlanned(planned);
  }
  return makeHistory(plan, builder.events, builder.state);
}

const TO_STRING = Symbol.for('fast-check/toStringMethod');

/** Wraps events and state. Prints as the plan only, so a failure report stays short. */
function makeHistory(
  plan: HistoryPlan,
  events: readonly StoredEvent[],
  state: ProjectionState,
): GroupHistory {
  const history: GroupHistory = {
    plan,
    events,
    state,
    memberIds: canonicalMemberIds(state),
  };
  Object.defineProperty(history, TO_STRING, {
    value: () => `buildHistory(${JSON.stringify(plan)})`,
    enumerable: false,
  });
  return history;
}

// ---------------------------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------------------------

const magnitude: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: 1, max: 20_000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 50_000_000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 10_000_000_000 }) },
);

const picks = (min: number, max: number) =>
  fc.array(fc.nat({ max: 50 }), { minLength: min, maxLength: max });

const itemSpec: fc.Arbitrary<ItemSpec> = fc.record({
  price: fc.oneof(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 50_000_000 })),
  who: picks(1, 4),
  weights: fc.array(fc.nat({ max: 9 }), { minLength: 1, maxLength: 4 }),
});

const rate: fc.Arbitrary<number> = fc.oneof(
  { weight: 7, arbitrary: fc.constant(1) },
  { weight: 3, arbitrary: fc.constantFrom(2, 3) },
);

const day: fc.Arbitrary<number> = fc.integer({ min: 0, max: 140 });

function expenseSpecOf(methods: readonly MethodName[]): fc.Arbitrary<ExpenseSpec> {
  return fc.record({
    method: fc.constantFrom(...methods),
    amount: magnitude,
    refund: fc.nat({ max: 3 }).map((n) => n === 0),
    rate,
    provisional: fc.boolean(),
    day,
    manual: fc.nat({ max: 4 }).map((n) => n === 0),
    everyone: fc.boolean(),
    payers: picks(1, 3),
    payerWeights: fc.array(fc.nat({ max: 9 }), { minLength: 1, maxLength: 3 }),
    parts: picks(1, 6),
    weights: fc.array(fc.nat({ max: 1000 }), { minLength: 1, maxLength: 6 }),
    items: fc.array(itemSpec, { minLength: 1, maxLength: 4 }),
    discount: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3000 })),
    tax: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3000 })),
    tip: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3000 })),
    taxIncluded: fc.boolean(),
  });
}

/** Recipe for an expense with any of the five split methods. */
export const expenseSpec: fc.Arbitrary<ExpenseSpec> = expenseSpecOf([
  'equal',
  'exact',
  'percent',
  'weight',
  'item',
]);

/** Recipe for an expense that can be refunded: equal, exact, percent or weight. */
export const refundableExpenseSpec: fc.Arbitrary<ExpenseSpec> = expenseSpecOf([
  'equal',
  'exact',
  'percent',
  'weight',
]);

/** Recipe for a settlement. About half are a part of what a debtor owes a creditor. */
export const settleSpec: fc.Arbitrary<SettleSpec> = fc.record({
  partial: fc.boolean(),
  from: fc.nat({ max: 50 }),
  to: fc.nat({ max: 50 }),
  amount: fc.oneof(fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 1, max: 5_000_000 })),
  frac: fc.integer({ min: 1, max: 100 }),
  rate: fc.oneof(
    { weight: 4, arbitrary: fc.constant(1) },
    { weight: 1, arbitrary: fc.constant(2) },
  ),
  day,
});

const pick = fc.nat({ max: 50 });
const maybeLen: fc.Arbitrary<number | null> = fc.option(fc.integer({ min: 0, max: 80 }), {
  nil: null,
});

/** One step of a history. Expenses are the most common. */
export const historyStep: fc.Arbitrary<HistoryStep> = fc.oneof(
  { weight: 8, arbitrary: expenseSpec.map((spec): HistoryStep => ({ kind: 'expense', spec })) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(pick, expenseSpec, fc.boolean())
      .map(([p, spec, stale]): HistoryStep => ({ kind: 'expenseUpdate', pick: p, spec, stale })),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(pick, fc.boolean())
      .map(([p, stale]): HistoryStep => ({ kind: 'expenseDelete', pick: p, stale })),
  },
  {
    weight: 1,
    arbitrary: pick.map((p): HistoryStep => ({ kind: 'expenseRestore', pick: p })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(pick, fc.integer({ min: 1, max: 4 }))
      .map(([p, r]): HistoryStep => ({ kind: 'confirmRate', pick: p, rate: r })),
  },
  { weight: 4, arbitrary: settleSpec.map((spec): HistoryStep => ({ kind: 'settle', spec })) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(pick, settleSpec, fc.boolean())
      .map(([p, spec, stale]): HistoryStep => ({ kind: 'settleUpdate', pick: p, spec, stale })),
  },
  { weight: 1, arbitrary: pick.map((p): HistoryStep => ({ kind: 'settleDelete', pick: p })) },
  { weight: 1, arbitrary: pick.map((p): HistoryStep => ({ kind: 'settleRestore', pick: p })) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.constantFrom('expense', 'settlement'), pick, pick)
      .map(([entity, p, version]): HistoryStep => ({ kind: 'rollback', entity, pick: p, version })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 140 }), maybeLen)
      .map(([join, len]): HistoryStep => ({ kind: 'member', join, len })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(pick, maybeLen)
      .map(([p, len]): HistoryStep => ({ kind: 'leave', pick: p, len })),
  },
  { weight: 1, arbitrary: pick.map((p): HistoryStep => ({ kind: 'archive', pick: p })) },
);

const memberSpec: fc.Arbitrary<MemberSpec> = fc.record({
  key: fc.integer({ min: 1, max: 9999 }),
  join: fc.integer({ min: 0, max: 60 }),
  len: maybeLen,
  second: fc.oneof(
    { weight: 4, arbitrary: fc.constant(null) },
    {
      weight: 1,
      arbitrary: fc.record({ gap: fc.integer({ min: 1, max: 30 }), len: maybeLen }),
    },
  ),
});

/** Recipe for a whole history: 2 to 8 members, then 0 to `maxSteps` steps. */
export function historyPlanOf(maxSteps = 30, maxMembers = 8): fc.Arbitrary<HistoryPlan> {
  return fc.record({
    members: fc.uniqueArray(memberSpec, {
      minLength: 2,
      maxLength: maxMembers,
      size: 'max',
      selector: (m) => m.key,
    }),
    steps: fc.array(historyStep, { minLength: 0, maxLength: maxSteps, size: 'max' }),
  });
}

/** Default history recipe. */
export const historyPlan: fc.Arbitrary<HistoryPlan> = historyPlanOf();

/** A valid stored event log of one group, with its projection. Built from `historyPlanOf`. */
export function groupHistoryOf(maxSteps = 30, maxMembers = 8): fc.Arbitrary<GroupHistory> {
  return historyPlanOf(maxSteps, maxMembers).map(buildHistory);
}

/** Default valid group history: up to 8 members and 30 steps. */
export const groupHistory: fc.Arbitrary<GroupHistory> = groupHistoryOf();

/** Live (not deleted) expense records of a state. */
export function liveExpenses(state: ProjectionState): ExpenseRecord[] {
  return Object.values(state.expenses).filter((e) => !e.deleted);
}
