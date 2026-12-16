import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The current public demo group (D36). At most one row (`id` is always 1). It points at the live
 * demo group and holds its token in clear text, because `GET /v1/demo` hands that token to anyone
 * who opens the start page: the demo group is public by design, and the token opens that group
 * only. Every other group keeps only a hash of its token (D01).
 *
 * A reset makes a new demo group, points this row at it, and deletes the old one through the
 * group delete path, all in one transaction under an advisory lock (`apps/api/src/demo/reset.ts`).
 * The purge of a group also deletes this row when it points at that group, so an operator delete
 * of the demo group leaves no stale token.
 */
export const demoGroup = pgTable(
  'demo_group',
  {
    id: smallint('id').primaryKey().default(1),
    groupId: uuid('group_id').notNull(),
    token: text('token').notNull(),
    /** When this demo group was made (database clock). */
    resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
    /** When the worker replaces it: `reset_at` plus `demo.resetHours`. */
    nextResetAt: timestamp('next_reset_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('demo_group_single_row', sql`${t.id} = 1`)],
);

/** Row read from `demo_group`. */
export type DemoGroupRow = typeof demoGroup.$inferSelect;
