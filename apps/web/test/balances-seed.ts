import { ClientEvent, newId, type PaymentHandle, type StoredEvent } from '@balance/schema';
import { setActiveGroupId } from '../src/db/identity';
import { EVENT_SCHEMA_VERSION } from '@balance/core';
import { buildCreateGroupEvents } from '../src/group/events';
import { saveGroup, toStoredEvent } from '../src/group/local';
import { TOKEN } from './helpers';

interface SeedExpense {
  title: string;
  date?: string;
  /** Custom category ID from `SeedOptions.categories`. Default: an unknown category. */
  categoryId?: string;
  /** Who paid, in minor units. */
  payers: Record<string, number>;
  /** Who owes, in minor units. Must add up to the payers. */
  shares: Record<string, number>;
}

interface SeedSettlement {
  from: string;
  to: string;
  amount: number;
  date?: string;
  /** Paid in another currency: its code, the rate to GBP and the GBP amount. Default: GBP. */
  foreign?: { currency: string; rate: string; baseAmount: number };
}

export interface SeedOptions {
  /** Member names. The first is the creator. */
  names: readonly string[];
  /** Name of the member this device is. Default: the first. */
  me?: string;
  /** Custom categories to create before the expenses; `parentId` makes a sub-category (D37). */
  categories?: readonly { id: string; name: string; icon: string; parentId?: string }[];
  expenses?: readonly SeedExpense[];
  settlements?: readonly SeedSettlement[];
  /** Payment handles by member name, saved with `member.updated`. */
  handles?: Readonly<Record<string, readonly PaymentHandle[]>>;
  /** Who wrote the handle events, by member name. Default: the creator. */
  handlesBy?: string;
  /** Time of the handle events. Default: 2025-09-02. */
  handlesAt?: string;
}

export interface Seeded {
  groupId: string;
  /** Member ID for each name. */
  ids: Record<string, string>;
  events: StoredEvent[];
  settlementIds: string[];
}

const CATEGORY_ID = '0190aaaa-0000-7000-8000-000000000001';

function envelope(groupId: string, authorId: string, entityId: string) {
  return {
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member' as const,
    author_member_id: authorId,
    device_id: 'device-of-ana',
    batch_id: null,
    client_ts: '2025-09-02T10:00:00.000Z',
    schema_version: EVENT_SCHEMA_VERSION,
  };
}

/** Put a group with members, expenses and settlements on this device. GBP, Europe/London. */
export async function seedBalancesGroup(options: SeedOptions): Promise<Seeded> {
  const [creator, ...others] = options.names;
  if (creator === undefined) throw new Error('names needs a creator');
  const built = buildCreateGroupEvents({
    name: 'Flat 12',
    baseCurrency: 'GBP',
    timeZone: 'Europe/London',
    creatorName: creator,
    otherNames: others,
    deviceId: 'device-of-ana',
    now: new Date('2025-09-01T10:00:00Z'),
  });
  const ids: Record<string, string> = {};
  for (const e of built.events) {
    if (e.type === 'member.added') ids[e.payload.name] = e.entity_id;
  }
  const id = (name: string) => ids[name] as string;
  const author = built.creatorId;
  const events: ClientEvent[] = [...built.events];

  for (const [name, list] of Object.entries(options.handles ?? {})) {
    events.push(
      ClientEvent.parse({
        ...envelope(
          built.groupId,
          options.handlesBy === undefined ? author : id(options.handlesBy),
          id(name),
        ),
        ...(options.handlesAt === undefined ? {} : { client_ts: options.handlesAt }),
        base_version: 1,
        type: 'member.updated',
        entity_type: 'member',
        payload: { name, payment_handles: [...list] },
      }),
    );
  }

  for (const c of options.categories ?? []) {
    events.push(
      ClientEvent.parse({
        ...envelope(built.groupId, author, c.id),
        type: 'category.created',
        entity_type: 'category',
        payload: {
          name: c.name,
          icon: c.icon,
          ...(c.parentId === undefined ? {} : { parent_id: c.parentId }),
        },
      }),
    );
  }

  for (const x of options.expenses ?? []) {
    const total = Object.values(x.payers).reduce((a, b) => a + b, 0);
    const line = ([name, amount]: [string, number]) => ({
      member_id: id(name),
      amount,
      base_amount: amount,
    });
    events.push(
      ClientEvent.parse({
        ...envelope(built.groupId, author, newId()),
        type: 'expense.created',
        entity_type: 'expense',
        payload: {
          title: x.title,
          expense_date: x.date ?? '2025-09-02',
          category_id: x.categoryId ?? CATEGORY_ID,
          amount: total,
          currency: 'GBP',
          rate: '1',
          rate_source: 'provider',
          base_amount: total,
          payers: Object.entries(x.payers).map(line),
          split: {
            method: 'exact',
            inputs: {
              participants: Object.entries(x.shares).map(([name, amount]) => ({
                member_id: id(name),
                amount,
              })),
            },
          },
          shares: Object.entries(x.shares).map(line),
          items: [],
          preset_id: null,
          recurring_bill_id: null,
          occurrence_date: null,
          note: null,
        },
      }),
    );
  }

  const settlementIds: string[] = [];
  for (const s of options.settlements ?? []) {
    const settlementId = newId();
    settlementIds.push(settlementId);
    events.push(
      ClientEvent.parse({
        ...envelope(built.groupId, author, settlementId),
        type: 'settlement.created',
        entity_type: 'settlement',
        payload: {
          from_member_id: id(s.from),
          to_member_id: id(s.to),
          amount: s.amount,
          currency: s.foreign?.currency ?? 'GBP',
          rate: s.foreign?.rate ?? '1',
          base_amount: s.foreign?.baseAmount ?? s.amount,
          ...(s.foreign === undefined ? {} : { rate_source: 'manual' }),
          settled_date: s.date ?? '2025-09-03',
          method: 'manual',
          note: null,
        },
      }),
    );
  }

  // The only update a seed makes is the first one of a member, so its version is 2.
  const stored = events.map((e, i) =>
    e.type === 'member.updated'
      ? { ...toStoredEvent(e, i + 1), entity_version: 2 }
      : toStoredEvent(e, i + 1),
  );
  await saveGroup({
    groupId: built.groupId,
    token: TOKEN,
    name: 'Flat 12',
    baseCurrency: 'GBP',
    events: stored,
    cursorSeq: stored.length,
    selectedMemberId: id(options.me ?? creator),
  });
  await setActiveGroupId(built.groupId);
  return { groupId: built.groupId, ids, events: stored, settlementIds };
}
