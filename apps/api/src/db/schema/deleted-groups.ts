import { sql } from 'drizzle-orm';
import { check, pgTable, uniqueIndex } from 'drizzle-orm/pg-core';
import { bytea } from './bytea';

/**
 * Tombstones of deleted groups (D27, O3). One row for each deleted group, with two hashes and
 * nothing else: no name, no date, no content. They serve two rules:
 *
 * | Column | Rule |
 * |---|---|
 * | `group_id_hash` | SHA-256 of the group ID. A create with that ID is refused, so no client can make the same group again. |
 * | `token_hash` | SHA-256 of the last group token. A late request with that token gets 410 `group_deleted`, not the uniform 401. |
 *
 * An older token (before a link rotation) is not here, so it still gets the uniform 401.
 */
export const deletedGroups = pgTable(
  'deleted_groups',
  {
    groupIdHash: bytea('group_id_hash').primaryKey(),
    tokenHash: bytea('token_hash').notNull(),
  },
  (t) => [
    uniqueIndex('deleted_groups_token_hash_key').on(t.tokenHash),
    check('deleted_groups_group_id_hash_len', sql`octet_length(${t.groupIdHash}) = 32`),
    check('deleted_groups_token_hash_len', sql`octet_length(${t.tokenHash}) = 32`),
  ],
);

/** Row read from `deleted_groups`. */
export type DeletedGroupRow = typeof deletedGroups.$inferSelect;
