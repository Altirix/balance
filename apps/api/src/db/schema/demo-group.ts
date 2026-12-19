import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The current public demo group (D36), one row. Its token is in clear text because `GET /v1/demo`
 * hands it to anyone: the demo group is public by design, and the token opens that group only.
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

export type DemoGroupRow = typeof demoGroup.$inferSelect;
