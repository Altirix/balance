import { sql } from 'drizzle-orm';
import { check, pgTable, uniqueIndex } from 'drizzle-orm/pg-core';
import { bytea } from './bytea';

/**
 * Tombstones of deleted groups (D27, O3): two hashes and nothing else. The group ID hash refuses a
 * create with that ID; the last token hash answers a late request with 410, not the uniform 401.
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

export type DeletedGroupRow = typeof deletedGroups.$inferSelect;
