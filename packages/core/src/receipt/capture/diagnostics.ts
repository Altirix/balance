/*
 * The numbers behind the "Details" view of the receipt camera (02 Architecture 13.3). Pure. The
 * camera adds each look's numbers here; "Copy numbers" turns them into a short text: the range of
 * each number over the session, how often each reason held a photo back, and a few facts about
 * the stream. No picture and nothing from the receipt is in it, and nothing is sent anywhere.
 */

/** The range of one number over a session. */
export interface StatRange {
  readonly min: number;
  readonly max: number;
  readonly sum: number;
  readonly count: number;
}

export interface CaptureStats {
  readonly ranges: Readonly<Record<string, StatRange>>;
  readonly counts: Readonly<Record<string, number>>;
  readonly facts: Readonly<Record<string, string>>;
}

export const emptyCaptureStats: CaptureStats = { ranges: {}, counts: {}, facts: {} };

/** The stats with the numbers of one look added; null and non-finite values are skipped. */
export function addStats(
  stats: CaptureStats,
  numbers: Readonly<Record<string, number | null | undefined>>,
  counts: readonly string[] = [],
): CaptureStats {
  const ranges = { ...stats.ranges };
  for (const [name, value] of Object.entries(numbers)) {
    if (value === null || value === undefined || !Number.isFinite(value)) continue;
    const r = ranges[name];
    ranges[name] =
      r === undefined
        ? { min: value, max: value, sum: value, count: 1 }
        : {
            min: Math.min(r.min, value),
            max: Math.max(r.max, value),
            sum: r.sum + value,
            count: r.count + 1,
          };
  }
  const nextCounts = { ...stats.counts };
  for (const name of counts) nextCounts[name] = (nextCounts[name] ?? 0) + 1;
  return { ranges, counts: nextCounts, facts: stats.facts };
}

/** The stats with facts set (stream size, mode, the camera's features). */
export function setStatsFacts(
  stats: CaptureStats,
  facts: Readonly<Record<string, string | number | boolean>>,
): CaptureStats {
  const next = { ...stats.facts };
  for (const [k, v] of Object.entries(facts)) next[k] = String(v);
  return { ...stats, facts: next };
}

/** A number with about three significant digits. */
export function shortNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  const digits =
    Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : Math.abs(value) >= 1 ? 2 : 3;
  return value.toFixed(digits);
}

/** The short text that "Copy numbers" copies: one line a fact, a range, or a count. */
export function statsSummary(stats: CaptureStats, title = 'Receipt camera numbers'): string {
  const lines = [title];
  for (const k of Object.keys(stats.facts).sort()) lines.push(`${k}: ${stats.facts[k]}`);
  for (const k of Object.keys(stats.ranges).sort()) {
    const r = stats.ranges[k] as StatRange;
    lines.push(
      `${k}: ${shortNumber(r.min)} to ${shortNumber(r.max)}, mean ${shortNumber(r.sum / r.count)} (${r.count})`,
    );
  }
  const counts = Object.entries(stats.counts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  if (counts.length > 0) lines.push(`counts: ${counts.map(([k, n]) => `${k} ${n}`).join(', ')}`);
  return lines.join('\n');
}
