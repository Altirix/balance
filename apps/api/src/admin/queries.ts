import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../db/client';
import { hashGroupId } from '../db/group-security';
import { inWarningPeriod, plannedAt, type RetentionSettings } from '../db/retention';
import { groups } from '../db/schema/index';
import { toStoredEventJson } from '../db/stored-event';
import { queryRows, rawRows } from '../db/raw-rows';
import { z } from 'zod/mini';

/**
 * Read side of `balance-admin`. Every query runs on the database with SQL aggregates. Nothing
 * here folds a group log in JavaScript, and nothing selects a token hash, a grant hash, or a PIN
 * hash: the PIN column is read only as `is not null`.
 *
 * Cost model, so an instance with many groups stays cheap:
 * - A page of groups is read from `groups` with one sort and a limit. The sort keys are columns
 *   of `groups` (`created_at`, `last_activity_at`, `storage_bytes`, `head_seq`).
 * - The per-group fields of a page cost one index probe each: the newest name event
 *   (`events_group_entity_seq_idx`), the newest event (`events_group_id_seq_key`), and the file
 *   rows (`attachment_objects_pkey`).
 * - Members and expenses of a page are counted from the events of those groups only, with
 *   `distinct on (group_id, entity_id)` over the lifecycle events. Cost grows with the events of
 *   the groups on the page, never with the instance.
 * - The group name is not a column that follows renames (`groups.name` is the name at creation).
 *   It is the payload of the newest `group.created` or `group.updated` event of the group.
 */

/** Groups read from the database in one round trip. */
const PAGE_SIZE = 200;

export const SORTS = ['created', 'activity', 'size', 'events'] as const;
export type SortKey = (typeof SORTS)[number];

/** State of a group. `deleted` is a tombstone: only its ID hash exists, so no row lists it. */
type GroupState = 'active' | 'deletion_pending' | 'deleting' | 'deleted';

/** One row of `groups list`. Times are UTC ISO strings. */
export interface GroupSummary {
  id: string;
  name: string;
  created_at: string;
  /** Time of the newest event of any author (a recurring post counts). Null: no event. */
  last_event_at: string | null;
  /** Last member activity: the clock of the inactive group rule (O3). */
  last_activity_at: string;
  members_active: number;
  members_archived: number;
  expenses: number;
  events: number;
  /** `groups.storage_bytes`: the counter that the group and instance quotas use. */
  event_bytes: number;
  file_count: number;
  /** Sum of `attachment_objects.bytes`: what the instance file cap counts. */
  file_bytes: number;
  pin_set: boolean;
  state: Exclude<GroupState, 'deleted'>;
  /** UTC `YYYY-MM-DD`, set only for `deletion_pending`. */
  deletion_planned_on: string | null;
}

/** Filters of `listGroups`. */
export interface ListOptions {
  sort: SortKey;
  /** Most rows. Null: all. */
  limit: number | null;
  /** Only groups with no member activity for this many days. */
  inactiveDays: number | null;
  retention: RetentionSettings;
}

interface Execute {
  execute: Database['execute'];
}

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
const isoUtc = (column: SQL): SQL => sql`to_char(${column} at time zone 'UTC', ${sql.raw(ISO)})`;

/** The sort column of each key and its direction. Ties go by `groups.id`, ascending. */
const SORT_COLUMNS: Record<SortKey, { column: SQL; type: SQL; desc: boolean }> = {
  // Newest first.
  created: { column: sql`groups.created_at`, type: sql`timestamptz`, desc: true },
  // Longest idle first: the question of an operator is which groups nobody uses.
  activity: { column: sql`groups.last_activity_at`, type: sql`timestamptz`, desc: false },
  // Largest first. Event bytes only: file bytes would need a join over every group.
  size: { column: sql`groups.storage_bytes`, type: sql`bigint`, desc: true },
  events: { column: sql`groups.head_seq`, type: sql`bigint`, desc: true },
};

function orderOf(sort: SortKey): SQL {
  const { column, desc } = SORT_COLUMNS[sort];
  return sql`${column} ${desc ? sql`desc` : sql`asc`}, groups.id`;
}

/** Where a page starts: after the last row of the previous page (keyset, not offset). */
interface PageCursor {
  key: string;
  id: string;
}

/** Rows after `cursor` in the order of `sort`. Each page costs the same, however deep it is. */
function afterCursor(sort: SortKey, cursor: PageCursor): SQL {
  const { column, type, desc } = SORT_COLUMNS[sort];
  const key = sql`cast(${cursor.key} as ${type})`;
  const beyond = desc ? sql`${column} < ${key}` : sql`${column} > ${key}`;
  return sql`(${beyond} or (${column} = ${key} and groups.id > ${cursor.id}::uuid))`;
}

const SummaryRow = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.string(),
  last_event_at: z.nullable(z.string()),
  last_activity_at: z.string(),
  events: z.string(),
  event_bytes: z.string(),
  file_count: z.string(),
  file_bytes: z.string(),
  pin_set: z.boolean(),
  deleting: z.boolean(),
  deletion_planned_on: z.nullable(z.string()),
  /** The sort column as text, for the cursor of the next page. */
  sort_key: z.string(),
});
type SummaryRow = z.infer<typeof SummaryRow>;

/** The page query. `where` and `order` use `groups` columns, which are unaliased here. */
async function summaryRows(
  db: Execute,
  where: SQL,
  sort: SortKey,
  limit: number,
  retention: RetentionSettings,
): Promise<SummaryRow[]> {
  const planned = retention.enabled
    ? sql`case when ${inWarningPeriod(retention)} then to_char(${plannedAt(retention)} at time zone 'UTC', 'YYYY-MM-DD') else null end`
    : sql`null`;
  return queryRows(
    db,
    sql`
      select
        groups.id::text as id,
        coalesce(
          (select e.payload->>'name' from events e
            where e.group_id = groups.id and e.entity_id = groups.id and e.entity_type = 'group'
              and e.type in ('group.created', 'group.updated')
            order by e.seq desc limit 1),
          groups.name
        ) as name,
        ${isoUtc(sql`groups.created_at`)} as created_at,
        (select ${isoUtc(sql`e.server_ts`)} from events e
          where e.group_id = groups.id and e.seq = groups.head_seq) as last_event_at,
        ${isoUtc(sql`groups.last_activity_at`)} as last_activity_at,
        groups.head_seq::text as events,
        groups.storage_bytes::text as event_bytes,
        (select count(*)::text from attachment_objects a where a.group_id = groups.id) as file_count,
        (select coalesce(sum(a.bytes), 0)::text from attachment_objects a
          where a.group_id = groups.id) as file_bytes,
        (groups.pin_hash is not null) as pin_set,
        (groups.deleted_at is not null) as deleting,
        ${planned} as deletion_planned_on,
        ${SORT_COLUMNS[sort].column}::text as sort_key
      from groups
      where ${where}
      order by ${orderOf(sort)}
      limit ${limit}`,
    SummaryRow,
  );
}

const CountRow = z.object({ group_id: z.string(), active: z.number(), archived: z.number() });

/** In list of UUID literals. IDs come from the database, never from user input. */
function idList(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

/**
 * Active and archived counts of an entity kind, from its lifecycle events: the newest of
 * `lifecycle` decides, and `off` is the type that takes an entity out (archived, deleted).
 * Rollbacks (`entity.rolled_back`, `batch.rolled_back`) are not applied: that needs the full
 * projection. The counts are for an overview, not for balances.
 */
async function lifecycleCounts(
  db: Execute,
  ids: readonly string[],
  entityType: 'member' | 'expense',
  lifecycle: readonly string[],
  off: string,
): Promise<Map<string, { active: number; archived: number }>> {
  const out = new Map<string, { active: number; archived: number }>();
  if (ids.length === 0) return out;
  const found = await queryRows(
    db,
    sql`
      select group_id::text as group_id,
        (count(*) filter (where last_type <> ${off}))::int as active,
        (count(*) filter (where last_type = ${off}))::int as archived
      from (
        select distinct on (group_id, entity_id) group_id, entity_id, type as last_type
        from events
        where group_id in (${idList(ids)}) and entity_type = ${entityType}
          and type in (${sql.join(
            lifecycle.map((t) => sql`${t}`),
            sql`, `,
          )})
        order by group_id, entity_id, seq desc
      ) s
      group by group_id`,
    CountRow,
  );
  for (const r of found) out.set(r.group_id, { active: r.active, archived: r.archived });
  return out;
}

async function toSummaries(db: Execute, page: readonly SummaryRow[]): Promise<GroupSummary[]> {
  const ids = page.map((r) => r.id);
  const members = await lifecycleCounts(
    db,
    ids,
    'member',
    ['member.added', 'member.archived', 'member.restored'],
    'member.archived',
  );
  const expenses = await lifecycleCounts(
    db,
    ids,
    'expense',
    ['expense.created', 'expense.deleted', 'expense.restored'],
    'expense.deleted',
  );
  return page.map((r) => ({
    id: r.id,
    name: r.name,
    created_at: r.created_at,
    last_event_at: r.last_event_at,
    last_activity_at: r.last_activity_at,
    members_active: members.get(r.id)?.active ?? 0,
    members_archived: members.get(r.id)?.archived ?? 0,
    expenses: expenses.get(r.id)?.active ?? 0,
    events: Number(r.events),
    event_bytes: Number(r.event_bytes),
    file_count: Number(r.file_count),
    file_bytes: Number(r.file_bytes),
    pin_set: r.pin_set,
    state: r.deleting ? 'deleting' : r.deletion_planned_on !== null ? 'deletion_pending' : 'active',
    deletion_planned_on: r.deletion_planned_on,
  }));
}

/**
 * Streams groups in pages of `PAGE_SIZE`, so memory holds one page. Each page starts after the
 * sort key and ID of the last row (keyset): a full listing of n groups reads n rows, where an
 * offset read n²/(2 × PAGE_SIZE). A group that changes while the listing runs can be missed or
 * seen twice: it is a view for a person, not a snapshot.
 */
export async function* listGroups(db: Execute, options: ListOptions): AsyncGenerator<GroupSummary> {
  const filter =
    options.inactiveDays === null
      ? sql`true`
      : sql`${groups.lastActivityAt} < now() - make_interval(days => ${options.inactiveDays}::int)`;
  let cursor: PageCursor | null = null;
  let left = options.limit ?? Number.POSITIVE_INFINITY;
  while (left > 0) {
    const size = Math.min(PAGE_SIZE, left);
    const where =
      cursor === null ? filter : sql`${filter} and ${afterCursor(options.sort, cursor)}`;
    const page = await summaryRows(db, where, options.sort, size, options.retention);
    for (const summary of await toSummaries(db, page)) yield summary;
    const last = page.at(-1);
    if (last === undefined || page.length < size) return;
    cursor = { key: last.sort_key, id: last.id };
    left -= page.length;
  }
}

/** Detail of one group, without any expense content. */
export interface GroupDetail extends GroupSummary {
  base_currency: string;
  time_zone: string;
  /** Names of members, active first, in name order. Member names are not expense content. */
  members: { name: string; archived: boolean }[];
  /** Currencies in expense and settlement events, and the base currency. */
  currencies: string[];
  event_counts: Record<string, number>;
  open_import_batches: number;
  pin_grants: number;
  devices: number;
  /** Not stored: the server keeps no date of a link rotation or a PIN change (06 Privacy). */
  link_rotated_on: null;
  pin_changed_on: null;
}

/** Tombstone answer: the ID hash is known, nothing else is. */
export interface DeletedGroup {
  id: string;
  state: 'deleted';
}

/** Detail of one group, a tombstone answer, or null when the ID is unknown. */
export async function showGroup(
  db: Execute,
  id: string,
  retention: RetentionSettings,
): Promise<GroupDetail | DeletedGroup | null> {
  const [row] = await summaryRows(db, sql`${groups.id} = ${id}::uuid`, 'created', 1, retention);
  if (row === undefined) {
    const [tomb] = await rawRows(
      db,
      sql`select 1 as one from deleted_groups where group_id_hash = ${hashGroupId(id)} limit 1`,
    );
    return tomb === undefined ? null : { id, state: 'deleted' };
  }
  const [summary] = await toSummaries(db, [row]);
  if (summary === undefined) return null;
  const [meta] = await queryRows(
    db,
    sql`select base_currency, time_zone from groups where id = ${id}::uuid`,
    z.object({ base_currency: z.string(), time_zone: z.string() }),
  );
  const memberRows = await queryRows(
    db,
    sql`
      select m.name, (st.type = 'member.archived') as archived
      from (
        select distinct on (entity_id) entity_id, payload->>'name' as name
        from events
        where group_id = ${id}::uuid and entity_type = 'member'
          and type in ('member.added', 'member.updated')
        order by entity_id, seq desc
      ) m
      join (
        select distinct on (entity_id) entity_id, type
        from events
        where group_id = ${id}::uuid and entity_type = 'member'
          and type in ('member.added', 'member.archived', 'member.restored')
        order by entity_id, seq desc
      ) st using (entity_id)
      order by archived, m.name`,
    z.object({ name: z.string(), archived: z.boolean() }),
  );
  const currencyRows = await queryRows(
    db,
    sql`
      select distinct payload->>'currency' as currency from events
      where group_id = ${id}::uuid
        and type in ('expense.created', 'expense.updated', 'settlement.created', 'settlement.updated')
        and payload->>'currency' is not null
      order by 1`,
    z.object({ currency: z.string() }),
  );
  const countRows = await queryRows(
    db,
    sql`select type, count(*)::int as n from events where group_id = ${id}::uuid group by type order by type`,
    z.object({ type: z.string(), n: z.number() }),
  );
  const [batches] = await queryRows(
    db,
    sql`
      select count(distinct b.batch_id)::int as n from events b
      where b.group_id = ${id}::uuid and b.batch_id is not null
        and not exists (select 1 from events c where c.group_id = b.group_id
          and c.type = 'import.committed' and c.entity_id = b.batch_id)
        and not exists (select 1 from events r where r.group_id = b.group_id
          and r.type = 'batch.rolled_back' and r.payload->>'target_batch_id' = b.batch_id::text)`,
    z.object({ n: z.number() }),
  );
  const [counters] = await queryRows(
    db,
    sql`select (select count(*)::int from pin_grants where group_id = ${id}::uuid) as grants,
        (select count(*)::int from devices where group_id = ${id}::uuid) as devices`,
    z.object({ grants: z.number(), devices: z.number() }),
  );
  const baseCurrency = meta?.base_currency ?? '';
  return {
    ...summary,
    base_currency: baseCurrency,
    time_zone: meta?.time_zone ?? '',
    members: memberRows,
    currencies: [...new Set([baseCurrency, ...currencyRows.map((c) => c.currency)])].sort(),
    event_counts: Object.fromEntries(countRows.map((c) => [c.type, c.n])),
    open_import_batches: batches?.n ?? 0,
    pin_grants: counters?.grants ?? 0,
    devices: counters?.devices ?? 0,
    link_rotated_on: null,
    pin_changed_on: null,
  };
}

/** The newest `count` events of a group as stored JSON. This is member data. */
export async function lastEvents(
  db: Database,
  id: string,
  count: number,
): Promise<ReturnType<typeof toStoredEventJson>[]> {
  const found = await db.query.events.findMany({
    where: (e, { eq }) => eq(e.groupId, id),
    orderBy: (e, { desc }) => desc(e.seq),
    limit: count,
  });
  return found.reverse().map(toStoredEventJson);
}

/** Instance totals for `stats`. */
export interface InstanceStats {
  groups: { active: number; deletion_pending: number; deleting: number; deleted: number };
  events: number;
  event_bytes: number;
  files: number;
  file_bytes: number;
  /** Groups still stored by creation month, oldest first, zeros included. */
  created_per_month: { month: string; groups: number }[];
}

/** Totals for the whole instance, in four aggregate queries. */
export async function instanceStats(
  db: Execute,
  retention: RetentionSettings,
): Promise<InstanceStats> {
  const warning = retention.enabled ? inWarningPeriod(retention) : sql`false`;
  const [g] = await queryRows(
    db,
    sql`select
        (count(*) filter (where groups.deleted_at is null and not ${warning}))::text as active,
        (count(*) filter (where ${warning}))::text as pending,
        (count(*) filter (where groups.deleted_at is not null))::text as deleting,
        coalesce(sum(groups.head_seq), 0)::text as events,
        coalesce(sum(groups.storage_bytes), 0)::text as bytes
      from groups`,
    z.object({
      active: z.string(),
      pending: z.string(),
      deleting: z.string(),
      events: z.string(),
      bytes: z.string(),
    }),
  );
  const [tombs] = await queryRows(
    db,
    sql`select count(*)::text as n from deleted_groups`,
    z.object({ n: z.string() }),
  );
  const [files] = await queryRows(
    db,
    sql`select count(*)::text as n, coalesce(sum(bytes), 0)::text as bytes from attachment_objects`,
    z.object({ n: z.string(), bytes: z.string() }),
  );
  const monthRows = await queryRows(
    db,
    sql`select to_char(date_trunc('month', created_at at time zone 'UTC'), 'YYYY-MM') as month,
        count(*)::int as n
      from groups
      where created_at >= date_trunc('month', now() at time zone 'UTC') - interval '11 months'
      group by 1 order by 1`,
    z.object({ month: z.string(), n: z.number() }),
  );
  const [nowRow] = await queryRows(
    db,
    sql`select to_char(date_trunc('month', now() at time zone 'UTC'), 'YYYY-MM') as month`,
    z.object({ month: z.string() }),
  );
  const counted = new Map(monthRows.map((m) => [m.month, m.n]));
  const months: { month: string; groups: number }[] = [];
  const [year = 1970, month = 1] = (nowRow?.month ?? '1970-01').split('-').map(Number);
  for (let back = 11; back >= 0; back -= 1) {
    const index = year * 12 + (month - 1) - back;
    const label = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    months.push({ month: label, groups: counted.get(label) ?? 0 });
  }
  return {
    groups: {
      active: Number(g?.active ?? 0),
      deletion_pending: Number(g?.pending ?? 0),
      deleting: Number(g?.deleting ?? 0),
      deleted: Number(tombs?.n ?? 0),
    },
    events: Number(g?.events ?? 0),
    event_bytes: Number(g?.bytes ?? 0),
    files: Number(files?.n ?? 0),
    file_bytes: Number(files?.bytes ?? 0),
    created_per_month: months,
  };
}
