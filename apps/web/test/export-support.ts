import {
  applyEvent,
  budgetEntityId,
  convertExpenseLines,
  convertMinor,
  currentEntityVersion,
  emptyState,
  parseRate,
  stampEvent,
  type ProjectionState,
} from '@balance/core';
import {
  categoryById,
  ClientEvent,
  DEFAULT_CATEGORIES,
  newId,
  type StoredEvent,
} from '@balance/schema';
import { setActiveGroupId } from '../src/db/identity';
import { saveGroup } from '../src/group/local';
import { TOKEN } from './helpers';

/** Default category IDs the tests use. */
export const FOOD = DEFAULT_CATEGORIES[0]?.entityId as string;
export const RENT = DEFAULT_CATEGORIES.find((c) => c.id === 'rent')?.entityId as string;

export interface EventOptions {
  readonly author?: string | 'system';
  readonly batchId?: string | null;
  readonly device?: string;
}

/**
 * Builds a confirmed log the way the server does: each client event is stamped and applied, so
 * entity versions and conflict flags are right. Used by the export and import tests.
 */
export class LogMaker {
  state: ProjectionState;
  readonly events: StoredEvent[] = [];
  readonly groupId = newId();
  readonly deviceId = 'device-of-ana';
  private clock = Date.parse('2026-01-01T10:00:00.000Z');
  readonly creatorId = newId();
  private creatorAdded = false;

  constructor() {
    this.state = emptyState(this.groupId);
  }

  /** Adds one event. The first author is the creator. */
  add(
    entityId: string,
    type: string,
    entityType: string,
    payload: unknown,
    options: EventOptions = {},
  ): StoredEvent {
    this.clock += 60_000;
    const system = options.author === 'system';
    const key = {
      type,
      entity_type: entityType,
      entity_id: entityId,
      batch_id: options.batchId ?? null,
      base_version: 0,
    } as Parameters<typeof currentEntityVersion>[1];
    const event = ClientEvent.parse({
      id: newId(),
      group_id: this.groupId,
      entity_id: entityId,
      base_version: currentEntityVersion(this.state, key),
      author_kind: system ? 'system' : 'member',
      author_member_id: system ? null : (options.author ?? this.creatorId),
      device_id: system ? 'system' : (options.device ?? this.deviceId),
      batch_id: options.batchId ?? null,
      client_ts: new Date(this.clock).toISOString(),
      schema_version: 1,
      type,
      entity_type: entityType,
      payload,
    });
    const stored = stampEvent(this.state, event, {
      seq: this.events.length + 1,
      serverTs: new Date(this.clock + 1000).toISOString(),
    });
    this.state = applyEvent(this.state, stored);
    this.events.push(stored);
    return stored;
  }

  group(name: string, baseCurrency = 'GBP', timeZone = 'Europe/London'): void {
    this.add(this.groupId, 'group.created', 'group', {
      name,
      base_currency: baseCurrency,
      time_zone: timeZone,
    });
  }

  /** Adds a member. The first one is the creator and authors itself. */
  member(name: string, joinDate = '2025-12-01'): string {
    const first = !this.creatorAdded;
    this.creatorAdded = true;
    const id = first ? this.creatorId : newId();
    this.add(id, 'member.added', 'member', {
      name,
      periods: [{ join_date: joinDate, leave_date: null }],
      payment_handles: [],
    });
    return id;
  }

  /**
   * Adds an expense with an exact split. `shares` and `payers` are minor units of `currency`.
   * Base lines come from core, so the projection accepts the event.
   */
  expense(input: {
    title: string;
    date?: string;
    amount: number;
    currency?: string;
    rate?: string;
    rateSource?: 'provider' | 'manual' | 'provisional';
    payers: Record<string, number>;
    shares: Record<string, number>;
    categoryId?: string;
    note?: string | null;
    id?: string;
    author?: string | 'system';
    batchId?: string | null;
    recurring?: { billId: string; date: string };
    entityId?: string;
  }): string {
    const baseCurrency = this.state.group?.data.base_currency ?? 'GBP';
    const currency = input.currency ?? baseCurrency;
    const rate = input.rate ?? '1';
    const payers = Object.entries(input.payers).map(([member_id, amount]) => ({
      member_id,
      amount,
    }));
    const shares = Object.entries(input.shares).map(([member_id, amount]) => ({
      member_id,
      amount,
    }));
    const converted = convertExpenseLines({
      amount: input.amount,
      currency,
      baseCurrency,
      rate,
      payers,
      shares,
    });
    const id = input.entityId ?? newId();
    this.add(
      id,
      'expense.created',
      'expense',
      {
        title: input.title,
        expense_date: input.date ?? '2026-01-05',
        category_id: input.categoryId ?? FOOD,
        amount: input.amount,
        currency,
        rate,
        rate_source: input.rateSource ?? (currency === baseCurrency ? 'provider' : 'manual'),
        base_amount: converted.base_amount,
        payers: converted.payers,
        split: { method: 'exact', inputs: { participants: shares } },
        shares: converted.shares,
        items: [],
        preset_id: null,
        recurring_bill_id: input.recurring?.billId ?? null,
        occurrence_date: input.recurring?.date ?? null,
        note: input.note ?? null,
      },
      { author: input.author, batchId: input.batchId },
    );
    return id;
  }

  /** `expense.updated` with the stored state and a patch of text fields. Returns the event. */
  editExpense(
    id: string,
    patch: { title?: string; note?: string | null; date?: string },
  ): StoredEvent {
    const record = this.state.expenses[id];
    if (record === undefined) throw new Error('unknown expense');
    return this.add(id, 'expense.updated', 'expense', {
      ...record.data,
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.note === undefined ? {} : { note: patch.note }),
      ...(patch.date === undefined ? {} : { expense_date: patch.date }),
    });
  }

  remove(type: 'expense' | 'settlement', id: string): StoredEvent {
    return this.add(id, `${type}.deleted`, type, {});
  }

  restore(type: 'expense' | 'settlement', id: string): StoredEvent {
    return this.add(id, `${type}.restored`, type, {});
  }

  /** `entity.rolled_back`: the entity returns to the state after `targetEventId`. */
  rollback(type: 'expense' | 'settlement', id: string, targetEventId: string): StoredEvent {
    return this.add(id, 'entity.rolled_back', type, { target_event_id: targetEventId });
  }

  settlement(input: {
    from: string;
    to: string;
    amount: number;
    currency?: string;
    rate?: string;
    baseAmount?: number;
    date?: string;
    note?: string | null;
  }): string {
    const id = newId();
    const baseCurrency = this.state.group?.data.base_currency ?? 'GBP';
    const currency = input.currency ?? baseCurrency;
    const rate = input.rate ?? '1';
    this.add(id, 'settlement.created', 'settlement', {
      from_member_id: input.from,
      to_member_id: input.to,
      amount: input.amount,
      currency,
      rate,
      base_amount:
        input.baseAmount ?? convertMinor(input.amount, parseRate(rate), currency, baseCurrency),
      settled_date: input.date ?? '2026-01-20',
      method: 'manual',
      note: input.note ?? null,
    });
    return id;
  }
}

/** Deterministic pseudo random numbers (mulberry32), so a failing seed can be replayed. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything `richLog` made, by name. */
export interface RichLog {
  readonly log: LogMaker;
  readonly ana: string;
  readonly ben: string;
  readonly chloe: string;
  readonly expenseIds: Record<string, string>;
  readonly categoryId: string;
  readonly attachmentId: string;
  readonly batchId: string;
}

/**
 * A group that uses every kind of event that the export must carry: custom category, preset,
 * recurring bill with a system-authored expense, foreign expenses with a provisional rate that is
 * confirmed later, edits, delete, restore, rollback, photos, a committed import batch and a
 * rolled back one.
 */
export function richLog(): RichLog {
  const log = new LogMaker();
  log.group('Rich flat');
  const ana = log.member('Ana');
  const ben = log.member('Ben');
  const chloe = log.member('Chloe');

  const categoryId = newId();
  log.add(categoryId, 'category.created', 'category', { name: 'Pets', icon: '🐶' });
  log.add(categoryId, 'category.updated', 'category', { name: 'Pet care', icon: '🐶' });

  const presetId = newId();
  log.add(presetId, 'preset.created', 'preset', {
    name: 'Even',
    split: {
      method: 'weight',
      inputs: { participants: [ana, ben, chloe].map((m) => ({ member_id: m, thousandths: 1000 })) },
    },
  });

  const expenseIds: Record<string, string> = {};
  expenseIds.dinner = log.expense({
    title: `Dinner with ${ana}`,
    note: `Paid for ${ben}`,
    amount: 9000,
    categoryId,
    payers: { [ana]: 5000, [ben]: 4000 },
    shares: { [ana]: 3000, [ben]: 3000, [chloe]: 3000 },
  });
  expenseIds.sushi = log.expense({
    title: 'Sushi',
    amount: 4500,
    currency: 'JPY',
    rate: '0.0052',
    rateSource: 'provisional',
    payers: { [ben]: 4500 },
    shares: { [ana]: 2250, [chloe]: 2250 },
  });
  const sushi = log.state.expenses[expenseIds.sushi as string]?.data;
  if (sushi === undefined) throw new Error('sushi');
  log.add(expenseIds.sushi as string, 'expense.rate_confirmed', 'expense', {
    rate: '0.0053',
    rate_date: '2026-01-05',
    ...(() => {
      const c = convertExpenseLines({
        amount: sushi.amount,
        currency: 'JPY',
        baseCurrency: 'GBP',
        rate: '0.0053',
        payers: sushi.payers,
        shares: sushi.shares,
      });
      return {
        base_amount: c.base_amount,
        payers: c.payers.map(({ member_id, base_amount }) => ({ member_id, base_amount })),
        shares: c.shares.map(({ member_id, base_amount }) => ({ member_id, base_amount })),
      };
    })(),
  });
  expenseIds.taxi = log.expense({
    title: 'Taxi',
    amount: 12345,
    currency: 'KWD',
    rate: '2.5',
    payers: { [chloe]: 12345 },
    shares: { [ana]: 4115, [ben]: 4115, [chloe]: 4115 },
  });
  expenseIds.refund = log.expense({
    title: 'Refund',
    amount: -1500,
    payers: { [ana]: -1500 },
    shares: { [ana]: -750, [chloe]: -750 },
  });

  // Edit, then roll the expense back to its first version.
  const created = log.events[log.events.length - 1] as StoredEvent;
  log.editExpense(expenseIds.refund as string, { title: 'Refund (edited)' });
  log.rollback('expense', expenseIds.refund as string, created.id);

  expenseIds.gone = log.expense({
    title: 'Deleted',
    amount: 800,
    payers: { [ana]: 800 },
    shares: { [ana]: 400, [ben]: 400 },
  });
  log.remove('expense', expenseIds.gone as string);
  expenseIds.back = log.expense({
    title: 'Restored',
    amount: 700,
    payers: { [ben]: 700 },
    shares: { [ana]: 350, [ben]: 350 },
  });
  log.remove('expense', expenseIds.back as string);
  log.restore('expense', expenseIds.back as string);

  // A recurring bill and an expense that the worker posted for it.
  const billId = newId();
  log.add(billId, 'recurring.created', 'recurring', {
    title: 'Rent',
    amount: 90000,
    currency: 'GBP',
    payer_member_id: ana,
    preset_id: null,
    split: {
      method: 'exact',
      inputs: {
        participants: [
          { member_id: ana, amount: 30000 },
          { member_id: ben, amount: 30000 },
          { member_id: chloe, amount: 30000 },
        ],
      },
    },
    category_id: RENT,
    frequency: 'monthly',
    anchor_date: '2026-01-01',
    day_of_month: 1,
    end_date: null,
    pro_rata: false,
  });
  expenseIds.rent = log.expense({
    title: 'Rent',
    amount: 90000,
    categoryId: RENT,
    date: '2026-01-01',
    payers: { [ana]: 90000 },
    shares: { [ana]: 30000, [ben]: 30000, [chloe]: 30000 },
    author: 'system',
    recurring: { billId, date: '2026-01-01' },
  });

  // Settlements: one in the group currency, one foreign, one deleted.
  log.settlement({ from: ben, to: ana, amount: 2000, note: 'cash' });
  log.settlement({
    from: chloe,
    to: ana,
    amount: 1000,
    currency: 'EUR',
    rate: '0.85',
    baseAmount: 850,
  });
  const dropped = log.settlement({ from: chloe, to: ben, amount: 300 });
  log.remove('settlement', dropped);

  // A photo on the dinner, then removed from the log of another one.
  const attachmentId = newId();
  log.add(attachmentId, 'attachment.added', 'attachment', {
    owner_type: 'expense',
    owner_id: expenseIds.dinner,
    mime: 'image/webp',
    bytes: 12000,
    width: 800,
    height: 600,
    sha256: 'a'.repeat(64),
  });
  const removedPhoto = newId();
  log.add(removedPhoto, 'attachment.added', 'attachment', {
    owner_type: 'expense',
    owner_id: expenseIds.taxi,
    mime: 'image/jpeg',
    bytes: 9000,
    width: 640,
    height: 480,
    sha256: 'b'.repeat(64),
  });
  log.add(removedPhoto, 'attachment.removed', 'attachment', {});

  // Roster and group edits.
  log.add(ben, 'member.updated', 'member', {
    name: 'Ben',
    payment_handles: [{ provider: 'paypal', value: 'ben@example.com' }],
  });
  log.add(chloe, 'member.period_changed', 'member', {
    periods: [{ join_date: '2025-12-01', leave_date: '2026-03-01' }],
  });
  log.add(log.groupId, 'group.updated', 'group', {
    name: 'Rich flat 2026',
    time_zone: 'Europe/London',
  });

  // Import batches: one stays, one is rolled back.
  const batchId = newId();
  const imported = log.expense({
    title: 'From the old app',
    amount: 2400,
    payers: { [ben]: 2400 },
    shares: { [ana]: 1200, [ben]: 1200 },
    batchId,
  });
  expenseIds.imported = imported;
  log.add(
    batchId,
    'import.committed',
    'batch',
    {
      source: 'splitwise',
      file_sha256: 'c'.repeat(64),
      event_count: 1,
    },
    { batchId },
  );
  const batch2 = newId();
  log.expense({
    title: 'Mistake',
    amount: 1000,
    payers: { [ana]: 1000 },
    shares: { [ana]: 500, [ben]: 500 },
    batchId: batch2,
  });
  log.add(
    batch2,
    'import.committed',
    'batch',
    {
      source: 'splitwise',
      file_sha256: 'd'.repeat(64),
      event_count: 1,
    },
    { batchId: batch2 },
  );
  log.add(batch2, 'batch.rolled_back', 'batch', { target_batch_id: batch2 });

  return { log, ana, ben, chloe, expenseIds, categoryId, attachmentId, batchId };
}

/** Puts a made log on this device as the active group, with `memberId` selected. */
export async function seedLog(log: LogMaker, memberId: string, token = TOKEN): Promise<void> {
  await saveGroup({
    groupId: log.groupId,
    token,
    name: log.state.group?.data.name ?? '',
    baseCurrency: log.state.group?.data.base_currency ?? 'GBP',
    events: log.events,
    cursorSeq: log.events.length,
    selectedMemberId: memberId,
  });
  await setActiveGroupId(log.groupId);
}

/** Bytes of a Blob. jsdom has no `Blob.stream`, so this reads with a `FileReader`. */
export function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

/** Text of a Blob with the byte order mark kept, as a spreadsheet would see the file. */
export async function blobText(blob: Blob): Promise<string> {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blobBytes(blob));
}

/** A group with two expenses in March 2026 and a budget for the group and for Food. */
export function budgetLog(): { log: LogMaker; ana: string } {
  const log = new LogMaker();
  log.group('Budget flat');
  const ana = log.member('Ana');
  const ben = log.member('Ben');
  const food = FOOD;
  log.expense({
    title: 'Shop',
    amount: 4000,
    payers: { [ana]: 4000 },
    shares: { [ana]: 2000, [ben]: 2000 },
    date: '2026-03-10',
    categoryId: food,
  });
  log.expense({
    title: 'Cinema',
    amount: 3000,
    payers: { [ben]: 3000 },
    shares: { [ana]: 1500, [ben]: 1500 },
    date: '2026-03-12',
    categoryId: RENT,
  });
  log.add(budgetEntityId(log.groupId, null), 'budget.set', 'budget', {
    category_id: null,
    amount: 6000,
  });
  log.add(budgetEntityId(log.groupId, food), 'budget.set', 'budget', {
    category_id: food,
    amount: 5000,
  });
  return { log, ana };
}

/**
 * A group with sub-categories (D37): Utilities › Water (default), Utilities › Bins (custom, under a
 * default parent), Pets (custom) › Vet (custom), and one expense in each, plus one filed under
 * Utilities itself.
 */
export function subcategoryLog() {
  const log = new LogMaker();
  log.group('Subs flat');
  const ana = log.member('Ana');
  const utilities = categoryById('utilities').entityId;
  const water = categoryById('water').entityId;
  const bins = newId();
  const pets = newId();
  const vet = newId();
  log.add(bins, 'category.created', 'category', { name: 'Bins', icon: '🗑️', parent_id: utilities });
  log.add(pets, 'category.created', 'category', { name: 'Pets', icon: '🐶' });
  log.add(vet, 'category.created', 'category', { name: 'Vet', icon: '🩺', parent_id: pets });
  const spend = (title: string, amount: number, categoryId: string) =>
    log.expense({
      title,
      amount,
      payers: { [ana]: amount },
      shares: { [ana]: amount },
      categoryId,
    });
  spend('Water bill', 3000, water);
  spend('Bin fee', 500, bins);
  spend('Jabs', 4000, vet);
  spend('Meter reading', 200, utilities);
  return { log, ana, ids: { utilities, water, bins, pets, vet } };
}
