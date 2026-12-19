import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { LimitsConfig } from '../config';
import type { Database } from './client';
import { lockForWrite, type RequestCredentials } from './group-security';
import { groups } from './schema/index';

/** Retention (O3), on the database clock: due only after a full warning period; never demo. */
export type RetentionSettings = Pick<
  LimitsConfig['retention'],
  'enabled' | 'inactiveMonths' | 'warningDays'
>;

function inactiveLimit(r: RetentionSettings): SQL {
  return sql`(${groups.lastActivityAt} + make_interval(months => ${r.inactiveMonths}::int))`;
}

function warningStart(r: RetentionSettings): SQL {
  return sql`(${inactiveLimit(r)} - make_interval(days => ${r.warningDays}::int))`;
}

export function plannedAt(r: RetentionSettings): SQL {
  return sql`greatest(${inactiveLimit(r)}, coalesce(${groups.retentionWarnedAt} + make_interval(days => ${r.warningDays}::int), ${inactiveLimit(r)}))`;
}

export function inWarningPeriod(r: RetentionSettings): SQL {
  return sql`(${groups.deletedAt} is null and not ${groups.demo} and ${warningStart(r)} <= now())`;
}

export function dueForDeletion(r: RetentionSettings): SQL {
  return sql`(${groups.deletedAt} is null and not ${groups.demo} and ${inactiveLimit(r)} <= now() and ${groups.retentionWarnedAt} is not null and ${groups.retentionWarnedAt} + make_interval(days => ${r.warningDays}::int) <= now())`;
}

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

/** "Keep group" works only in the warning period, so no other access time is stored (O3). */
export async function keepGroup(
  db: Database,
  groupId: string,
  credentials: RequestCredentials,
  r: RetentionSettings,
): Promise<string | null> {
  await db.transaction(async (tx) => {
    await lockForWrite(tx, groupId, credentials);
    if (!r.enabled) return;
    await tx
      .update(groups)
      .set({ lastActivityAt: sql`now()`, retentionWarnedAt: null })
      .where(and(eq(groups.id, groupId), inWarningPeriod(r)));
  });
  return deletionPlannedOn(db, groupId, r);
}
