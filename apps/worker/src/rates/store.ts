import { sql } from 'drizzle-orm';
import { fxRates, type Database } from '@balance/api/store';
import type { RateSnapshot } from './provider';

/** Rows of one insert statement. Keeps the statement far below the parameter limit. */
const UPSERT_CHUNK = 500;

/**
 * Stores snapshots in `fx_rates`. Idempotent: the key is (date, base, quote), a row that exists
 * with the same rate and source is left alone, and a changed rate (a provider correction) is
 * overwritten. The source of each rate is `snapshot.sources[quote]`, else `source`. A rate whose
 * source is in `pinnedSources` is insert only: it never replaces a stored row, so a source that
 * revises past days (a blend) cannot change a rate the server already compares claims with. A
 * rate of any other source replaces a stored row, a pinned one included. Rows go in one fixed order (date, then quote) in one transaction, so two workers
 * that store the same days at once wait for each other and never deadlock. Returns the number
 * of rows read from the snapshots.
 */
export async function upsertSnapshots(
  db: Database,
  snapshots: readonly RateSnapshot[],
  source: string,
  fetchedAt: Date,
  pinnedSources: readonly string[] = [],
): Promise<number> {
  const rows = snapshots
    .flatMap((s) =>
      Object.entries(s.rates).map(([quote, rate]) => ({
        date: s.date,
        base: s.base,
        quote,
        rate,
        source: s.sources?.[quote] ?? source,
        fetchedAt,
      })),
    )
    .sort((a, b) => (a.date === b.date ? (a.quote < b.quote ? -1 : 1) : a.date < b.date ? -1 : 1));
  if (rows.length === 0) return 0;
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      const pinned = chunk.filter((r) => pinnedSources.includes(r.source));
      const replaceable = chunk.filter((r) => !pinnedSources.includes(r.source));
      if (pinned.length > 0) await tx.insert(fxRates).values(pinned).onConflictDoNothing();
      if (replaceable.length === 0) continue;
      await tx
        .insert(fxRates)
        .values(replaceable)
        .onConflictDoUpdate({
          target: [fxRates.date, fxRates.base, fxRates.quote],
          set: {
            rate: sql`excluded.rate`,
            source: sql`excluded.source`,
            fetchedAt: sql`excluded.fetched_at`,
          },
          setWhere: sql`${fxRates.rate} is distinct from excluded.rate or ${fxRates.source} is distinct from excluded.source`,
        });
    }
  });
  return rows.length;
}

/** Dates in `[from, to]` that have at least one stored rate for `base`, ascending. */
export async function storedDates(
  db: Database,
  base: string,
  from: string,
  to: string,
): Promise<string[]> {
  const result = (await db.execute(
    sql`select distinct ${fxRates.date} as d from ${fxRates} where ${fxRates.base} = ${base} and ${fxRates.date} between ${from}::date and ${to}::date order by d`,
  )) as unknown as { rows: { d: string }[] };
  return result.rows.map((r) => r.d);
}
