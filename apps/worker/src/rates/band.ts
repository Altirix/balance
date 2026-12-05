import { sql } from 'drizzle-orm';
import { fxRates, type Database } from '@balance/api/store';
import type { Log } from '../log';
import type { RateSnapshot } from './provider';

/** One quote that the plausibility band refused. */
export interface RefusedRate {
  quote: string;
  date: string;
  /** The ratio of the new rate to the last stored one, as a factor of at least 1 (an inverse ratio is flipped). */
  factor: number;
}

/** What `applyBand` returns: the snapshots without the refused quotes, and the refusals. */
export interface BandResult {
  snapshots: RateSnapshot[];
  refused: RefusedRate[];
}

/** Refused days in a row that a band keeps to decide a re-anchor. */
export const REANCHOR_AFTER_REFUSED_DAYS = 3;

/**
 * Refused quotes that no good day has followed yet, per base and quote, newest last. A job keeps one
 * of these between runs, so refusals on separate days (one `latest` call a day) still add up. It is
 * lost on a restart, which only delays a re-anchor.
 */
export type BandMemory = Map<string, { date: string; rate: number }[]>;

interface Known {
  date: string;
  rate: number;
}

/**
 * A rate as a number, for the ratio only. No money is computed from it: the stored value stays
 * the decimal text of the provider. Null for a text that is not a positive finite number.
 */
function asRatio(text: string): number | null {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Stored rates of `base` that can be the reference of a snapshot in `[from, to]`: for each quote
 * the newest stored day before `from`, and every stored day inside the range. Sorted by date.
 */
async function loadReferences(
  db: Database,
  base: string,
  from: string,
  to: string,
): Promise<Map<string, Known[]>> {
  const before = (await db.execute(
    sql`select distinct on (quote) quote, date::text as d, rate from ${fxRates}
        where base = ${base} and date < ${from}::date order by quote, date desc`,
  )) as unknown as { rows: { quote: string; d: string; rate: string }[] };
  const inside = (await db.execute(
    sql`select quote, date::text as d, rate from ${fxRates}
        where base = ${base} and date between ${from}::date and ${to}::date order by date`,
  )) as unknown as { rows: { quote: string; d: string; rate: string }[] };
  const map = new Map<string, Known[]>();
  for (const row of [...before.rows, ...inside.rows]) {
    const rate = asRatio(String(row.rate));
    if (rate === null) continue;
    const list = map.get(row.quote) ?? [];
    list.push({ date: row.d, rate });
    map.set(row.quote, list);
  }
  return map;
}

/**
 * Plausibility band of the rate job (security review M3-14, S12). A quote whose ratio to the last
 * stored day of the same currency (strictly before the snapshot day) is above `maxFactor`, or
 * below its inverse, is dropped from the snapshot and logged. The first day of a currency has no
 * reference and passes. Snapshots are read in date order, and a quote that passed becomes the
 * reference of the next day in the same batch, so one range request is checked day by day. A
 * refused quote is not a reference. The other quotes of the day are kept.
 *
 * Re-anchor (review U6): a wrong first day, or a real jump, would refuse every later quote for
 * ever, because a refused quote never becomes a reference. After `REANCHOR_AFTER_REFUSED_DAYS`
 * refused days in a row for one quote, all within the band of each other, the third is accepted
 * as the new reference and `rate band re-anchored` is logged. A good day in between resets the count.
 */
export async function applyBand(
  db: Database,
  snapshots: readonly RateSnapshot[],
  maxFactor: number,
  log: Log,
  memory: BandMemory = new Map(),
): Promise<BandResult> {
  if (snapshots.length === 0) return { snapshots: [], refused: [] };
  const ordered = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const refused: RefusedRate[] = [];
  const kept: RateSnapshot[] = [];
  // Snapshots of one base only: the provider has one base. Group by base to be safe.
  const byBase = new Map<string, RateSnapshot[]>();
  for (const s of ordered) byBase.set(s.base, [...(byBase.get(s.base) ?? []), s]);
  for (const [base, group] of byBase) {
    const from = group[0]?.date ?? '';
    const to = group.at(-1)?.date ?? '';
    const references = await loadReferences(db, base, from, to);
    for (const s of group) {
      const rates: Record<string, string> = {};
      for (const [quote, text] of Object.entries(s.rates)) {
        const next = asRatio(text);
        const list = references.get(quote) ?? [];
        const previous = [...list].reverse().find((k) => k.date < s.date);
        if (next !== null && previous !== undefined) {
          const ratio = next / previous.rate;
          const factor = ratio >= 1 ? ratio : 1 / ratio;
          if (factor > maxFactor) {
            const key = `${base}/${quote}`;
            const pending = (memory.get(key) ?? []).filter((p) => p.date !== s.date);
            pending.push({ date: s.date, rate: next });
            while (pending.length > REANCHOR_AFTER_REFUSED_DAYS) pending.shift();
            const rs = pending.map((p) => p.rate);
            const spread = Math.max(...rs) / Math.min(...rs);
            if (pending.length === REANCHOR_AFTER_REFUSED_DAYS && spread <= maxFactor) {
              memory.delete(key);
              log(
                'warn',
                `rate band re-anchored: quote ${quote} on ${s.date} accepted at ${text} after ` +
                  `${REANCHOR_AFTER_REFUSED_DAYS} refused days in a row that agree within the band`,
              );
              rates[quote] = text;
              references.set(quote, [
                ...list.filter((k) => k.date !== s.date),
                { date: s.date, rate: next },
              ]);
              continue;
            }
            memory.set(key, pending);
            const entry = { quote, date: s.date, factor };
            refused.push(entry);
            log(
              'warn',
              `rate refused: quote ${quote} on ${s.date} moved by ` +
                `a factor of ${factor.toFixed(2)}, band ${maxFactor}`,
            );
            continue;
          }
        }
        rates[quote] = text;
        memory.delete(`${base}/${quote}`);
        if (next !== null) {
          const known = [...list.filter((k) => k.date !== s.date), { date: s.date, rate: next }];
          known.sort((a, b) => (a.date < b.date ? -1 : 1));
          references.set(quote, known);
        }
      }
      kept.push({ ...s, rates });
    }
  }
  return { snapshots: kept, refused };
}
