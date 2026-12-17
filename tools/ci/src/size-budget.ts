/*
 * Two-tier size budgets. A size over its hard limit fails CI. A size at or above
 * `warnAt` × limit (size-budgets.config.json) passes but is flagged: a GitHub warning
 * annotation on the run and a line in the job summary, so a slim-down can start before
 * the next change hits the limit.
 */
import { appendFileSync } from 'node:fs';
import { toolConfig } from './config.js';

type Level = 'ok' | 'warn' | 'over';

export interface Reading {
  name: string;
  /** Bytes, as the budget counts them (brotli for bundles, raw for the precache). */
  bytes: number;
  limitBytes: number;
}

export interface Judged extends Reading {
  level: Level;
  /** Share of the hard limit used, 0–1+. */
  used: number;
}

export function warnAt(): number {
  return toolConfig<{ warnAt: number }>('size-budgets.config.json').warnAt;
}

export function judge(reading: Reading, warnRatio: number): Judged {
  const used = reading.bytes / reading.limitBytes;
  const level = used > 1 ? 'over' : used >= warnRatio ? 'warn' : 'ok';
  return { ...reading, level, used };
}

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;
const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;
const MARK: Record<Level, string> = { ok: 'ok', warn: 'WARN', over: 'OVER' };

/** One line per budget, for the log. */
function reportLine(j: Judged): string {
  return `${MARK[j.level].padEnd(4)}  ${j.name}: ${kb(j.bytes)} of ${kb(j.limitBytes)} (${pct(j.used)})`;
}

/** A GitHub Actions annotation for a budget that needs attention, or null when it is fine. */
export function annotation(j: Judged, warnRatio: number, fix: string): string | null {
  if (j.level === 'ok') return null;
  const headroom = kb(j.limitBytes - j.bytes);
  const text =
    j.level === 'over'
      ? `${j.name} is ${kb(j.bytes)}, over its ${kb(j.limitBytes)} limit. ${fix}`
      : `${j.name} is ${kb(j.bytes)}, ${pct(j.used)} of its ${kb(j.limitBytes)} limit ` +
        `(warning from ${pct(warnRatio)}, ${headroom} left). Plan a slim-down before it fails.`;
  return `::${j.level === 'over' ? 'error' : 'warning'} title=Size budget::${text}`;
}

/** Markdown table for the job summary. */
export function summaryTable(judged: Judged[], warnRatio: number): string {
  const rows = judged.map(
    (j) =>
      `| ${j.name} | ${kb(j.bytes)} | ${kb(j.limitBytes)} | ${pct(j.used)} | ${MARK[j.level]} |`,
  );
  return [
    `Warning from ${pct(warnRatio)} of a limit; over the limit fails.`,
    '',
    '| Budget | Size | Limit | Used | |',
    '|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}

/** Prints the report, annotations and summary; returns false when any budget is over. */
export function report(title: string, judged: Judged[], warnRatio: number, fix: string): boolean {
  for (const j of judged) {
    const line = annotation(j, warnRatio, fix);
    console.log(reportLine(j));
    if (line !== null) console.log(line);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `### ${title}\n\n${summaryTable(judged, warnRatio)}\n`);
  return judged.every((j) => j.level !== 'over');
}
