import {
  applyEvent,
  convertExpenseLines,
  convertMinor,
  currentEntityVersion,
  emptyState,
  parseRate,
  stampEvent,
  type ProjectionState,
} from '@balance/core';
import {
  ClientEvent,
  DEFAULT_CATEGORIES,
  newId,
  type DemoInfo,
  type PaymentHandle,
  type StoredEvent,
} from '@balance/schema';
import { saveGroup } from '../src/group/local';
import { TOKEN } from './helpers';

/*
 * The one way tests make a group: `world()` builds its confirmed log the way the server does
 * (every event stamped and folded by core), and `save()` puts it on this device.
 *
 *   const g = await world().member('Dan', { joined: '2025-10-15' })
 *     .expense({ title: 'Dinner', payers: { Ana: 6000 }, shares: { Ben: 3000, Dan: 3000 } })
 *     .save({ me: 'Ben' });
 *
 * Members are named in the test's words; `g.ids.Dan` (or `g.dan`) is the member ID.
 */

/** The category of an expense that names none: Food. */
export const FOOD = DEFAULT_CATEGORIES[0]?.entityId as string;
const MINUTE = 60_000;

/** Who wrote an event, when, and in which import batch. Default: the creator, at the clock. */
export interface By {
  /** A member name or ID, or 'system' for the server's own events (recurring runs). */
  author?: string;
  device?: string;
  batchId?: string | null;
  /** The client time; the server time is the same. */
  ts?: string;
  /** The version the change starts from. Default: the current one (no conflict). */
  base?: number;
}

export interface ExpenseInput extends By {
  title: string;
  /** Default: what the payers paid. */
  amount?: number;
  /** Who paid, in minor units of `currency`, by member name or ID. */
  payers?: Readonly<Record<string, number>>;
  /** Who owes, in minor units of `currency` (an exact split). They add up to `amount`. */
  shares?: Readonly<Record<string, number>>;
  /** One payer of `amount`, instead of `payers`. */
  paidBy?: string;
  /** An equal split of `amount` between these members, instead of `shares` (even amounts). */
  split?: readonly string[];
  /** The expense date. Default: the day of the clock. */
  date?: string;
  categoryId?: string;
  currency?: string;
  rate?: string;
  rateSource?: 'provider' | 'manual' | 'provisional';
  note?: string | null;
  recurring?: { billId: string; date: string };
  /** The expense ID. Default: a new one. */
  id?: string;
  /** Payload fields to set as they are (items, a preset). */
  with?: Readonly<Record<string, unknown>>;
}

export interface SettlementInput extends By {
  from: string;
  to: string;
  amount: number;
  /** Default: the day of the clock. */
  date?: string;
  note?: string | null;
  /** Paid in another currency: its rate to the group currency, and the group amount if set. */
  currency?: string;
  rate?: string;
  baseAmount?: number;
}

export interface WorldOptions<N extends string> {
  /** Member names, all joined when the group was made. The first one made the group. */
  members?: readonly N[];
  name?: string;
  currency?: string;
  timeZone?: string;
  /** The day the group was made, at 10:00 UTC. The clock of later events starts then. */
  on?: string;
  /** Where the clock of the events after the group was made starts instead. */
  at?: string;
}

export interface SaveOptions {
  /** The member this device is. Default: the creator; null: nobody chosen yet. */
  me?: string | null;
  token?: string;
  demo?: DemoInfo;
}

/** A saved group: its ID, its log, and each member ID by name (`ids.Ana`) and in lower case (`ana`). */
export type Saved<N extends string> = {
  readonly groupId: string;
  readonly creatorId: string;
  readonly ids: Readonly<Record<N, string>>;
  readonly events: StoredEvent[];
  readonly lastSeq: number;
  /** The group and the member this device is, as the app's commands take them. */
  readonly who: { groupId: string; memberId: string };
  /** The settlement IDs, in the order they were added. */
  readonly settlementIds: readonly string[];
} & (string extends N ? unknown : { readonly [K in N as Lowercase<K>]: string });

const day = (iso: string) => iso.slice(0, 10);

export class World<N extends string> {
  readonly groupId = newId();
  readonly events: StoredEvent[] = [];
  readonly ids = {} as Record<N, string>;
  readonly settlementIds: string[] = [];
  state: ProjectionState;
  /** The client time of the next event; each event moves it on a minute. */
  clock: string;
  /** The member who made the group: the first member, and the author of events by default. */
  readonly creatorId = newId();

  constructor(options: WorldOptions<N>) {
    this.state = emptyState(this.groupId);
    const on = options.on ?? '2025-09-01';
    // The group and its first members are one creation, at one time.
    const made = { ts: `${on}T10:00:00.000Z` };
    this.clock = options.at ?? made.ts;
    const group = {
      name: options.name ?? 'Flat 12',
      base_currency: options.currency ?? 'GBP',
      time_zone: options.timeZone ?? 'Europe/London',
    };
    this.add(this.groupId, 'group.created', 'group', group, made);
    for (const name of options.members ?? (['Ana', 'Ben', 'Chloe'] as N[])) {
      this.member(name, { joined: on, ...made });
    }
  }

  /** The ID of a member by name. An ID is returned as it is. */
  id(nameOrId: string): string {
    return (this.ids as Record<string, string>)[nameOrId] ?? nameOrId;
  }

  /** The last event added. */
  get last(): StoredEvent {
    const event = this.events[this.events.length - 1];
    if (event === undefined) throw new Error('the log is empty');
    return event;
  }

  /** Adds any event, stamped as the server stamps it. */
  add(
    entityId: string,
    type: string,
    entityType: string,
    payload: unknown,
    by: By = {},
  ): StoredEvent {
    const system = by.author === 'system';
    const ts = by.ts ?? this.clock;
    if (by.ts === undefined) this.clock = new Date(Date.parse(this.clock) + MINUTE).toISOString();
    const key = {
      type,
      entity_type: entityType,
      entity_id: entityId,
      batch_id: by.batchId ?? null,
      base_version: 0,
    } as Parameters<typeof currentEntityVersion>[1];
    const event = ClientEvent.parse({
      id: newId(),
      group_id: this.groupId,
      entity_id: entityId,
      base_version: by.base ?? currentEntityVersion(this.state, key),
      author_kind: system ? 'system' : 'member',
      author_member_id: system
        ? null
        : by.author === undefined
          ? this.creatorId
          : this.id(by.author),
      device_id: system ? 'system' : (by.device ?? 'device-of-ana'),
      batch_id: by.batchId ?? null,
      client_ts: ts,
      schema_version: 1,
      type,
      entity_type: entityType,
      payload,
    });
    const stored = stampEvent(this.state, event, { seq: this.events.length + 1, serverTs: ts });
    this.state = applyEvent(this.state, stored);
    this.events.push(stored);
    return stored;
  }

  /** A member who joins on `joined` (default: the day of the clock). */
  member<M extends string>(name: M, options: By & { joined?: string } = {}): World<N | M> {
    const id = Object.keys(this.ids).length === 0 ? this.creatorId : newId();
    const { joined, ...by } = options;
    this.add(
      id,
      'member.added',
      'member',
      {
        name,
        periods: [{ join_date: joined ?? day(this.clock), leave_date: null }],
        payment_handles: [],
      },
      by,
    );
    (this.ids as Record<string, string>)[name] = id;
    return this as World<N | M>;
  }

  /** The payment handles of a member (`member.updated`). */
  handles(name: N, handles: readonly PaymentHandle[], by: By = {}): this {
    this.add(
      this.id(name),
      'member.updated',
      'member',
      { name, payment_handles: [...handles] },
      by,
    );
    return this;
  }

  /** A custom category; `parentId` makes it a sub-category (D37). */
  category(c: { id?: string; name: string; icon: string; parentId?: string }, by: By = {}): this {
    const payload = { name: c.name, icon: c.icon };
    this.add(
      c.id ?? newId(),
      'category.created',
      'category',
      c.parentId === undefined ? payload : { ...payload, parent_id: c.parentId },
      by,
    );
    return this;
  }

  /** An expense. */
  expense(input: ExpenseInput): this {
    this.add(input.id ?? newId(), 'expense.created', 'expense', this.expensePayload(input), input);
    return this;
  }

  /** The payload of an expense. Group-currency lines come from core, so the fold accepts it. */
  expensePayload(input: ExpenseInput) {
    const baseCurrency = this.state.group?.data.base_currency ?? 'GBP';
    const currency = input.currency ?? baseCurrency;
    const rate = input.rate ?? '1';
    const paid = input.payers ?? { [input.paidBy ?? '']: input.amount ?? 0 };
    const amount = input.amount ?? Object.values(paid).reduce((a, b) => a + b, 0);
    const lines = (by: Readonly<Record<string, number>>) =>
      Object.entries(by).map(([who, n]) => ({ member_id: this.id(who), amount: n }));
    const equal = input.split?.map((who) => this.id(who));
    const shares = equal?.map((member_id) => ({ member_id, amount: amount / equal.length }));
    const converted = convertExpenseLines({
      amount,
      currency,
      baseCurrency,
      rate,
      payers: lines(paid),
      shares: shares ?? lines(input.shares ?? {}),
    });
    return {
      title: input.title,
      expense_date: input.date ?? day(input.ts ?? this.clock),
      category_id: input.categoryId ?? FOOD,
      amount,
      currency,
      rate,
      rate_source: input.rateSource ?? (currency === baseCurrency ? 'provider' : 'manual'),
      base_amount: converted.base_amount,
      payers: converted.payers,
      split:
        equal === undefined
          ? { method: 'exact', inputs: { participants: lines(input.shares ?? {}) } }
          : {
              method: 'equal',
              inputs: { participants: equal.map((member_id) => ({ member_id })) },
            },
      shares: converted.shares,
      items: [],
      preset_id: null,
      recurring_bill_id: input.recurring?.billId ?? null,
      occurrence_date: input.recurring?.date ?? null,
      note: input.note ?? null,
      ...input.with,
    };
  }

  /** `expense.updated` with the stored expense and a patch of payload fields. */
  editExpense(id: string, patch: Readonly<Record<string, unknown>>, by: By = {}): this {
    const record = this.state.expenses[id];
    if (record === undefined) throw new Error('unknown expense');
    this.add(id, 'expense.updated', 'expense', { ...record.data, ...patch }, by);
    return this;
  }

  /** A settlement, in the group currency unless `currency` is given. */
  settlement(input: SettlementInput): this {
    const id = newId();
    this.settlementIds.push(id);
    this.add(id, 'settlement.created', 'settlement', this.settlementPayload(input), input);
    return this;
  }

  /** The payload of a settlement. */
  settlementPayload(input: SettlementInput) {
    const baseCurrency = this.state.group?.data.base_currency ?? 'GBP';
    const currency = input.currency ?? baseCurrency;
    const rate = input.rate ?? '1';
    return {
      from_member_id: this.id(input.from),
      to_member_id: this.id(input.to),
      amount: input.amount,
      currency,
      rate,
      base_amount:
        input.baseAmount ?? convertMinor(input.amount, parseRate(rate), currency, baseCurrency),
      ...(currency === baseCurrency ? {} : { rate_source: 'manual' }),
      settled_date: input.date ?? day(input.ts ?? this.clock),
      method: 'manual',
      note: input.note ?? null,
    };
  }

  /** A comment on an expense, by its writer (`author`); written when the event is made. */
  comment(expenseId: string, text: string, by: By & { id?: string } = {}): this {
    const data = {
      expense_id: expenseId,
      member_id: by.author === undefined ? this.creatorId : this.id(by.author),
      written_at: by.ts ?? this.clock,
      text,
    };
    this.add(by.id ?? newId(), 'comment.added', 'comment', data, by);
    return this;
  }

  remove(type: 'expense' | 'settlement', id: string, by: By = {}): this {
    this.add(id, `${type}.deleted`, type, {}, by);
    return this;
  }

  restore(type: 'expense' | 'settlement', id: string, by: By = {}): this {
    this.add(id, `${type}.restored`, type, {}, by);
    return this;
  }

  /** `entity.rolled_back`: the entity returns to the state after `targetEventId`. */
  rollback(type: 'expense' | 'settlement', id: string, targetEventId: string, by: By = {}): this {
    this.add(id, 'entity.rolled_back', type, { target_event_id: targetEventId }, by);
    return this;
  }

  /** Puts the group and its log on this device as the active group. */
  async save(options: SaveOptions = {}): Promise<Saved<N>> {
    const me = options.me === undefined ? this.creatorId : options.me && this.id(options.me);
    await saveGroup({
      groupId: this.groupId,
      token: options.token ?? TOKEN,
      name: this.state.group?.data.name ?? '',
      baseCurrency: this.state.group?.data.base_currency ?? 'GBP',
      events: this.events,
      cursorSeq: this.events.length,
      selectedMemberId: me,
      ...(options.demo === undefined ? {} : { demo: options.demo }),
    });
    const lower = Object.fromEntries(
      Object.entries(this.ids).map(([name, id]) => [name.toLowerCase(), id]),
    );
    return {
      ...lower,
      groupId: this.groupId,
      creatorId: this.creatorId,
      ids: this.ids,
      events: this.events,
      lastSeq: this.events.length,
      settlementIds: this.settlementIds,
      who: { groupId: this.groupId, memberId: me ?? '' },
    } as Saved<N>;
  }
}

/** A new group: Flat 12, GBP, Europe/London, with Ana (who made it), Ben and Chloe. */
export function world<const N extends string = 'Ana' | 'Ben' | 'Chloe'>(
  options: WorldOptions<N> = {},
): World<N> {
  return new World(options);
}

/** The default group and Dan, who joined on 15 Oct 2025: `world().member('Dan', ...)` saved. */
export type WithDan = Saved<'Ana' | 'Ben' | 'Chloe' | 'Dan'>;
