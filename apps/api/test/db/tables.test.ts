import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { PURGED_TABLES } from '../../src/db/group-delete';
import * as schema from '../../src/db/schema/index';

/*
 * Two questions that every server table answers, asked of the schema itself, so a new table fails
 * here until someone has thought about it.
 */

const TABLES = Object.values(schema)
  .filter((value) => value instanceof PgTable)
  .map((table) => ({ table, ...getTableConfig(table) }));

const hasColumn = (table: (typeof TABLES)[number], name: string) =>
  table.columns.some((column) => column.name === name);

/**
 * What keeps each table from growing without end. Not needed for a table whose rows expire
 * (`expires_at`) or that holds one row (a `..._single_row` check). "One for each request" is no
 * answer: cap it, or delete the oldest, as group_security_log and push_subscriptions do.
 */
const BOUNDS: Record<string, string> = {
  groups: 'the group limits of a server; an inactive group is deleted (O3)',
  events: 'the push limits and rate limits; a deleted group takes its log along',
  devices: 'one for the device that made the group',
  deleted_groups: 'one for each deleted group: its ID and a date',
  attachment_objects: 'MAX_ATTACHMENTS_PER_OWNER',
  fx_rates: 'one for each currency and day',
  recurring_bills: 'one for each bill in the log',
  recurring_occurrences: 'one for each run of a bill',
  accounts: 'one for each person',
  account_passkeys: 'MAX_PASSKEYS_PER_ACCOUNT',
  account_sessions: 'MAX_SESSIONS_PER_ACCOUNT',
  account_sso_links: 'one for each account',
  member_links: 'one for each member',
  member_resets: 'one for each member',
  member_reset_votes: 'one for each member and voter',
  group_admins: 'one for each member',
  group_security_log: 'the newest 1,000 of each group',
  pin_grants: 'the newest of each group',
  push_subscriptions: 'MAX_DEVICES_PER_GROUP',
};

describe('every server table', () => {
  it('has something that keeps it from growing without end', () => {
    const open = TABLES.filter((table) => {
      const oneRow = table.checks.some((check) => check.name.endsWith('_single_row'));
      return !oneRow && !hasColumn(table, 'expires_at') && BOUNDS[table.name] === undefined;
    });

    expect(open.map((table) => table.name)).toEqual([]);
  });

  it('leaves with its group when it holds data of one', () => {
    const purged = new Set<PgTable>(PURGED_TABLES);
    const cascades = (table: (typeof TABLES)[number]) =>
      table.foreignKeys.some(
        (key) => key.onDelete === 'cascade' && purged.has(key.reference().foreignTable),
      );
    const kept = TABLES.filter(
      (table) => hasColumn(table, 'group_id') && !purged.has(table.table) && !cascades(table),
    );

    // The log goes first, on its own (purgeGroup).
    expect(kept.map((table) => table.name).sort()).toEqual(['events']);
  });
});
