import { project, stampEvent } from '@balance/core';
import { ClientEvent, newId, type StoredEvent } from '@balance/schema';
import { setActiveGroupId } from '../src/db/identity';
import { saveGroup } from '../src/group/local';
import { TOKEN } from './helpers';

export const FOOD = '00000000-0000-7000-8000-000000000001';
export const OTHER = '00000000-0000-7000-8000-000000000005';

interface Add {
  type: string;
  entity_type: string;
  entity_id: string;
  payload: unknown;
  base_version?: number;
  author?: string | null;
  device?: string;
  batch?: string | null;
  ts?: string;
}

/**
 * Builds a confirmed log the way the server would: each event is stamped with seq,
 * entity version and conflict flag by the core `stampEvent`.
 */
export class LogBuilder {
  readonly groupId = newId();
  readonly events: StoredEvent[] = [];
  readonly ids: Record<string, string> = {};
  ts = '2025-11-20T09:00:00.000Z';

  add(e: Add): StoredEvent {
    const author = e.author === undefined ? this.ids.Ana : e.author;
    const system = author === null;
    const client = ClientEvent.parse({
      id: newId(),
      group_id: this.groupId,
      entity_id: e.entity_id,
      base_version: e.base_version ?? (e.type.endsWith('.created') ? 0 : this.versionOf(e.entity_id)),
      author_kind: system ? 'system' : 'member',
      author_member_id: author ?? null,
      device_id: system ? 'system' : (e.device ?? 'device-of-ana'),
      batch_id: e.batch ?? null,
      client_ts: e.ts ?? this.ts,
      schema_version: 1,
      type: e.type,
      entity_type: e.entity_type,
      payload: e.payload,
    });
    const state = project(this.events, this.groupId);
    const stored = stampEvent(state, client, {
      seq: this.events.length + 1,
      serverTs: e.ts ?? this.ts,
    });
    this.events.push(stored);
    return stored;
  }

  private versionOf(entityId: string): number {
    return this.events.filter((x) => x.entity_id === entityId).length;
  }

  /** Group with Ana, Ben, Chloe created by Ana at the current `ts`. */
  createGroup(names: readonly string[] = ['Ana', 'Ben', 'Chloe']): void {
    this.ids.Ana = newId();
    this.add({
      type: 'group.created',
      entity_type: 'group',
      entity_id: this.groupId,
      payload: { name: 'Flat 12', base_currency: 'GBP', time_zone: 'Europe/London' },
    });
    names.forEach((name) => {
      const id = name === 'Ana' ? (this.ids.Ana as string) : newId();
      this.ids[name] = id;
      this.add({
        type: 'member.added',
        entity_type: 'member',
        entity_id: id,
        payload: {
          name,
          periods: [{ join_date: '2025-11-20', leave_date: null }],
          payment_handles: [],
        },
      });
    });
  }

  /** Expense of `amount` paid by `payer` and split equally between `between` (even amounts only). */
  expense(
    title: string,
    amount: number,
    payer: string,
    between: readonly string[],
    extra: Partial<Add> = {},
    overrides: Record<string, unknown> = {},
  ): StoredEvent {
    const each = amount / between.length;
    const line = (id: string, n: number) => ({ member_id: id, amount: n, base_amount: n });
    return this.add({
      type: 'expense.created',
      entity_type: 'expense',
      entity_id: newId(),
      payload: this.expensePayload(title, amount, payer, between, each, overrides),
      ...extra,
    });
  }

  expensePayload(
    title: string,
    amount: number,
    payer: string,
    between: readonly string[],
    each: number,
    overrides: Record<string, unknown> = {},
  ) {
    const line = (id: string, n: number) => ({ member_id: id, amount: n, base_amount: n });
    return {
      title,
      expense_date: '2025-11-20',
      category_id: FOOD,
      amount,
      currency: 'GBP',
      rate: '1',
      rate_source: 'provider',
      base_amount: amount,
      payers: [line(this.id(payer), amount)],
      split: {
        method: 'equal',
        inputs: { participants: between.map((n) => ({ member_id: this.id(n) })) },
      },
      shares: between.map((n) => line(this.id(n), each)),
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
      ...overrides,
    };
  }

  id(name: string): string {
    const id = this.ids[name];
    if (id === undefined) throw new Error(`unknown member ${name}`);
    return id;
  }

  settlement(from: string, to: string, amount: number, extra: Partial<Add> = {}): StoredEvent {
    return this.add({
      type: 'settlement.created',
      entity_type: 'settlement',
      entity_id: newId(),
      payload: this.settlementPayload(from, to, amount),
      ...extra,
    });
  }

  settlementPayload(from: string, to: string, amount: number) {
    return {
      from_member_id: this.id(from),
      to_member_id: this.id(to),
      amount,
      currency: 'GBP',
      rate: '1',
      base_amount: amount,
      settled_date: '2025-11-30',
      method: 'manual',
      note: null,
    };
  }

  /** Put the group and its log on this device. `me` is the selected member. */
  async save(me = 'Ana'): Promise<void> {
    await saveGroup({
      groupId: this.groupId,
      token: TOKEN,
      name: 'Flat 12',
      baseCurrency: 'GBP',
      events: this.events,
      cursorSeq: this.events.length,
      selectedMemberId: this.id(me),
    });
    await setActiveGroupId(this.groupId);
  }
}
