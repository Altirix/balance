import { budgetEntityId, convertExpenseLines } from '@balance/core';
import { categoryById, DEFAULT_CATEGORIES, newId, type StoredEvent } from '@balance/schema';
import { FOOD, world, type World } from './world';

/** Default category IDs the tests use. */
const RENT = DEFAULT_CATEGORIES.find((c) => c.id === 'rent')?.entityId as string;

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
  readonly log: World<string>;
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
  const log = world({ name: 'Rich flat', on: '2025-12-01', at: '2026-01-05T10:00:00.000Z' });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
  const chloe = log.id('Chloe');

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
  }).last.entity_id;
  expenseIds.sushi = log.expense({
    title: 'Sushi',
    amount: 4500,
    currency: 'JPY',
    rate: '0.0052',
    rateSource: 'provisional',
    payers: { [ben]: 4500 },
    shares: { [ana]: 2250, [chloe]: 2250 },
  }).last.entity_id;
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
  }).last.entity_id;
  expenseIds.refund = log.expense({
    title: 'Refund',
    amount: -1500,
    payers: { [ana]: -1500 },
    shares: { [ana]: -750, [chloe]: -750 },
  }).last.entity_id;

  // Edit, then roll the expense back to its first version.
  const created = log.events[log.events.length - 1] as StoredEvent;
  log.editExpense(expenseIds.refund as string, { title: 'Refund (edited)' });
  log.rollback('expense', expenseIds.refund as string, created.id);

  expenseIds.gone = log.expense({
    title: 'Deleted',
    amount: 800,
    payers: { [ana]: 800 },
    shares: { [ana]: 400, [ben]: 400 },
  }).last.entity_id;
  log.remove('expense', expenseIds.gone as string);
  expenseIds.back = log.expense({
    title: 'Restored',
    amount: 700,
    payers: { [ben]: 700 },
    shares: { [ana]: 350, [ben]: 350 },
  }).last.entity_id;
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
  }).last.entity_id;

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
  const dropped = log.settlement({ from: chloe, to: ben, amount: 300 }).last.entity_id;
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
  }).last.entity_id;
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
export function budgetLog(): { log: World<string>; ana: string } {
  const log = world({ name: 'Budget flat', members: ['Ana', 'Ben'] });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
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
  const log = world({ name: 'Subs flat', members: ['Ana'] });
  const ana = log.id('Ana');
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
