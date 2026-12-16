import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { LimitsConfig } from '../config';
import type { Database } from './client';
import { assertCredentials, GroupDeletedError, type RequestCredentials } from './group-security';
import { groups } from './schema/index';

/**
 * Inactive group retention (decision O3). All times come from the database clock (`now()`), never
 * from a process clock, so the API and the worker agree.
 *
 * | Term | Rule |
 * |---|---|
 * | Activity | An accepted member event (`groups.last_activity_at`), or "Keep group". Never a read, never a worker post. |
 * | Warning period | From `last_activity_at + inactiveMonths - warningDays` on. The API reports the planned date. |
 * | Warned | `retention_warned_at`: the first tick of the worker that saw the group in the warning period. |
 * | Due | `last_activity_at + inactiveMonths` has passed, and the group was warned `warningDays` ago or more. |
 * | Demo group | Never warned and never due (D36). The demo reset replaces it. |
 *
 * The planned date is the later of the two. So the date that a member saw never moves earlier,
 * and a worker that was down, or a clock that jumped, never deletes without a full warning period
 * on record.
 */
export type RetentionSettings = Pick<
  LimitsConfig['retention'],
  'enabled' | 'inactiveMonths' | 'warningDays'
>;

/** `last_activity_at + inactiveMonths`. */
function inactiveLimit(r: RetentionSettings): SQL {
  return sql`(${groups.lastActivityAt} + make_interval(months => ${r.inactiveMonths}::int))`;
}

/** Start of the warning period: the inactive limit minus `warningDays`. */
function warningStart(r: RetentionSettings): SQL {
  return sql`(${inactiveLimit(r)} - make_interval(days => ${r.warningDays}::int))`;
}

/** The planned deletion time: the inactive limit, or warned plus `warningDays` when later. */
export function plannedAt(r: RetentionSettings): SQL {
  return sql`greatest(${inactiveLimit(r)}, coalesce(${groups.retentionWarnedAt} + make_interval(days => ${r.warningDays}::int), ${inactiveLimit(r)}))`;
}

/**
 * SQL: the group is live and in the warning period now. A demo group (D36) never is: its reset
 * replaces it long before it could be idle, and the rule must not fight the reset.
 */
export function inWarningPeriod(r: RetentionSettings): SQL {
  return sql`(${groups.deletedAt} is null and not ${groups.demo} and ${warningStart(r)} <= now())`;
}

/** SQL: the group is live, not a demo group, and due for deletion now. */
export function dueForDeletion(r: RetentionSettings): SQL {
  return sql`(${groups.deletedAt} is null and not ${groups.demo} and ${inactiveLimit(r)} <= now() and ${groups.retentionWarnedAt} is not null and ${groups.retentionWarnedAt} + make_interval(days => ${r.warningDays}::int) <= now())`;
}

/**
 * The planned deletion date of a group as UTC `YYYY-MM-DD`, or null when the group is not in the
 * warning period (or retention is off, or the group is gone).
 */
export async function deletionPlannedOn(
  db: Pick<Database, 'select'>,
  groupId: string,
  r: RetentionSettings,
): Promise<string | null> {
  if (!r.enabled) return null;
  const [row] = await db
    .select({
      on: sql<
        string | null
      >`case when ${inWarningPeriod(r)} then to_char(${plannedAt(r)} at time zone 'UTC', 'YYYY-MM-DD') else null end`,
    })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  return row?.on ?? null;
}

/**
 * "Keep group" (O3): counts as activity, so the group leaves the warning period. Runs under the
 * group row lock with the credential check of every write (PIN review, R2). Changes nothing when the
 * group is not in the warning period: the app offers the action only then, and the server stores
 * no other access time. Returns the planned date afterwards (null). Throws like a push for
 * changed credentials or a deleted group.
 */
export async function keepGroup(
  db: Database,
  groupId: string,
  credentials: RequestCredentials,
  r: RetentionSettings,
): Promise<string | null> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ tokenHash: groups.tokenHash, pinHash: groups.pinHash, deletedAt: groups.deletedAt })
      .from(groups)
      .where(eq(groups.id, groupId))
      .for('update');
    // Only a purge removes a group row.
    if (row === undefined) throw new GroupDeletedError();
    await assertCredentials(tx, groupId, row, credentials);
    if (!r.enabled) return;
    await tx
      .update(groups)
      .set({ lastActivityAt: sql`now()`, retentionWarnedAt: null })
      .where(and(eq(groups.id, groupId), inWarningPeriod(r)));
  });
  return deletionPlannedOn(db, groupId, r);
}
