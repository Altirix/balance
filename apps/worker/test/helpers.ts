import { PGlite } from '@electric-sql/pglite';
import { and, asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { ClientEvent, newId } from '@balance/schema';
import {
  appendEvents,
  createFoldingStateLoader,
  createGroupWithEvents,
  dbSchema,
  events,
  hashGroupToken,
  MIGRATIONS_FOLDER,
  newGroupToken,
  recurringBills,
  type Database,
  type GroupStateLoader,
  SERVER_CALLER,
} from '@balance/api/store';
import { silentLog } from '../src/log';
import { upsertSnapshots } from '../src/rates/store';
import { runTick, type TickDeps, type TickReport } from '../src/tick';

/** Fresh in-memory PGlite database with the API migrations applied. */
export interface TestDb {
  client: PGlite;
  db: Database;
}

export async function openTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const db = drizzle(client, { schema: dbSchema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { client, db };
}

/** One member period. */
export interface Period {
  join_date: string;
  leave_date: string | null;
}

/** A test group: its ID, token, and member IDs in creation order. */
export interface TestGroup {
  groupId: string;
  token: string;
  ana: string;
  ben: string;
  cleo: string;
}

const DEVICE = 'device-test-1';

function envelope(groupId: string, entityId: string, baseVersion: number, author: string) {
  return {
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: author,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-12-01T10:00:00.000Z',
    schema_version: 1,
  };
}

/** Builds a member event of `author` and parses it with the client schema. */
export function memberEvent(
  groupId: string,
  author: string,
  fields: { type: string; entity_type: string; entity_id: string; base_version?: number },
  payload: unknown,
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(groupId, fields.entity_id, fields.base_version ?? 0, author),
    type: fields.type,
    entity_type: fields.entity_type,
    payload,
  });
}

const ALWAYS: Period[] = [{ join_date: '2026-01-01', leave_date: null }];

/**
 * Creates a group (Europe/Berlin, `baseCurrency`, default EUR) with members Ana, Ben and Cleo. `periods` overrides the
 * active periods of a member (all default to active from 2026-01-01).
 */
export async function seedGroup(
  db: Database,
  periods: Partial<Record<'ana' | 'ben' | 'cleo', Period[]>> = {},
  loader: GroupStateLoader = createFoldingStateLoader(),
  baseCurrency = 'EUR',
): Promise<TestGroup> {
  const groupId = newId();
  const ana = newId();
  const ben = newId();
  const cleo = newId();
  const token = newGroupToken();
  const added = (id: string, name: string, p: Period[] = ALWAYS) =>
    memberEvent(
      groupId,
      ana,
      { type: 'member.added', entity_type: 'member', entity_id: id },
      { name, periods: p, payment_handles: [] },
    );
  await createGroupWithEvents(
    db,
    {
      tokenHash: hashGroupToken(token),
      event: memberEvent(
        groupId,
        ana,
        { type: 'group.created', entity_type: 'group', entity_id: groupId },
        { name: 'Flat 3', base_currency: baseCurrency, time_zone: 'Europe/Berlin' },
      ),
      followUp: [
        added(ana, 'Ana', periods.ana),
        added(ben, 'Ben', periods.ben),
        added(cleo, 'Cleo', periods.cleo),
      ],
    },
    { loader },
  );
  return { groupId, token, ana, ben, cleo };
}

/** Fields of a recurring bill; the defaults make a monthly EUR rent split equally by all. */
export interface BillFields {
  title?: string;
  amount?: number;
  currency?: string;
  payer?: string;
  presetId?: string | null;
  split?: unknown;
  frequency?: 'weekly' | 'monthly' | 'yearly';
  anchor?: string;
  dayOfMonth?: number | null;
  end?: string | null;
  proRata?: boolean;
}

/** Payload of `recurring.created` or `recurring.updated`. */
export function billPayload(g: TestGroup, f: BillFields = {}): Record<string, unknown> {
  const presetId = f.presetId ?? null;
  return {
    title: f.title ?? 'Rent',
    amount: f.amount ?? 90_000,
    currency: f.currency ?? 'EUR',
    payer_member_id: f.payer ?? g.ana,
    preset_id: presetId,
    split:
      presetId !== null
        ? null
        : (f.split ?? {
            method: 'equal',
            inputs: { participants: [g.ana, g.ben, g.cleo].map((member_id) => ({ member_id })) },
          }),
    category_id: CATEGORY,
    frequency: f.frequency ?? 'monthly',
    anchor_date: f.anchor ?? '2027-01-15',
    day_of_month: f.dayOfMonth ?? null,
    end_date: f.end ?? null,
    pro_rata: f.proRata ?? false,
  };
}

/** Category of every test bill. */
export const CATEGORY = newId();

/** Pushes member events like a client and fails the test when the push is rejected. */
export async function push(
  db: Database,
  groupId: string,
  list: ClientEvent[],
  loader: GroupStateLoader = createFoldingStateLoader(),
): Promise<void> {
  const out = await appendEvents(db, groupId, list, { loader, caller: SERVER_CALLER });
  if (!out.accepted) {
    throw new Error(`push rejected: ${out.results.map((r) => r.code ?? r.status).join(', ')}`);
  }
}

/** Creates a recurring bill and returns its ID. */
export async function createBill(db: Database, g: TestGroup, f: BillFields = {}): Promise<string> {
  const billId = newId();
  await push(db, g.groupId, [
    memberEvent(
      g.groupId,
      g.ana,
      { type: 'recurring.created', entity_type: 'recurring', entity_id: billId },
      billPayload(g, f),
    ),
  ]);
  return billId;
}

/** Current entity version of a bill from its events. */
async function billVersion(db: Database, groupId: string, billId: string): Promise<number> {
  const rows = await db
    .select({ v: events.entityVersion })
    .from(events)
    .where(and(eq(events.groupId, groupId), eq(events.entityId, billId)))
    .orderBy(asc(events.seq));
  return rows.at(-1)?.v ?? 0;
}

/** Pushes a `recurring.*` change of an existing bill. */
export async function changeBill(
  db: Database,
  g: TestGroup,
  billId: string,
  type: 'recurring.updated' | 'recurring.paused' | 'recurring.resumed' | 'recurring.deleted',
  payload: unknown = {},
): Promise<void> {
  const base = await billVersion(db, g.groupId, billId);
  await push(db, g.groupId, [
    memberEvent(
      g.groupId,
      g.ana,
      { type, entity_type: 'recurring', entity_id: billId, base_version: base },
      payload,
    ),
  ]);
}

/** Tick dependencies with a fresh loader, silent log, and a batch of 100. */
export function tickDeps(db: Database, extra: Partial<TickDeps> = {}): TickDeps {
  return { db, loader: createFoldingStateLoader(), batchSize: 100, log: silentLog, ...extra };
}

/** Runs one tick at the instant `iso`. */
export function tickAt(deps: TickDeps, iso: string): Promise<TickReport> {
  return runTick(deps, new Date(iso));
}

/** System-authored `expense.created` events of a group, in seq order. */
export async function postedExpenses(db: Database, groupId: string) {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.groupId, groupId), eq(events.authorKind, 'system')))
    .orderBy(asc(events.seq));
  return rows.map((r) => ({
    row: r,
    payload: r.payload as {
      expense_date: string;
      occurrence_date: string;
      recurring_bill_id: string;
      amount: number;
      currency: string;
      rate: string;
      rate_source: string;
      rate_date?: string;
      base_amount: number;
      payers: { member_id: string; amount: number; base_amount: number }[];
      shares: { member_id: string; amount: number; base_amount: number }[];
      split: { method: string };
    },
  }));
}

/** Stored `next_due` of a bill, or undefined when it has no row. */
export async function nextDueOf(
  db: Database,
  groupId: string,
  billId: string,
): Promise<string | null | undefined> {
  const [row] = await db
    .select({ nextDue: recurringBills.nextDue })
    .from(recurringBills)
    .where(and(eq(recurringBills.groupId, groupId), eq(recurringBills.id, billId)));
  return row?.nextDue;
}

/** Stores the provider rates of one published day (base EUR), like the rate job does. */
export async function publishRates(
  db: Database,
  date: string,
  rates: Record<string, string>,
): Promise<void> {
  await upsertSnapshots(db, [{ base: 'EUR', date, rates }], 'test', new Date(`${date}T16:30:00Z`));
}
