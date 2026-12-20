/*
 * Two-tier size budgets (docs/guide/developer-guide.md, 10.3). Over the limit fails CI; from
 * `warnAt` × limit (size-budgets.config.json) it passes with a warning annotation and a line in
 * the job summary, so a slim-down can start before the next change hits the limit.
 * Usage: tsx src/size-budget.ts bundle [--dir <web app>]   size-limit's brotli sizes
 *        tsx src/size-budget.ts precache --dir <built app>  the raw files sw.js downloads
 */
import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { parseJson, REPO_ROOT, runIfMain, toolConfig } from './config.js';

type Level = 'ok' | 'warn' | 'over';

export interface Reading {
  name: string;
  /** Bytes as the budget counts them: brotli for bundles, raw for the precache. */
  bytes: number;
  limitBytes: number;
}

export interface Judged extends Reading {
  level: Level;
  /** Share of the limit used. */
  used: number;
}

export function judge(reading: Reading, warnRatio: number): Judged {
  const used = reading.bytes / reading.limitBytes;
  return { ...reading, level: used > 1 ? 'over' : used >= warnRatio ? 'warn' : 'ok', used };
}

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;
const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;
const MARK: Record<Level, string> = { ok: 'ok', warn: 'WARN', over: 'OVER' };

/** A GitHub Actions annotation for a budget that needs attention, or null when it is fine. */
export function annotation(j: Judged, warnRatio: number, fix: string): string | null {
  if (j.level === 'ok') return null;
  const text =
    j.level === 'over'
      ? `${j.name} is ${kb(j.bytes)}, over its ${kb(j.limitBytes)} limit. ${fix}`
      : `${j.name} is ${kb(j.bytes)}, ${pct(j.used)} of its ${kb(j.limitBytes)} limit ` +
        `(warning from ${pct(warnRatio)}, ${kb(j.limitBytes - j.bytes)} left). Plan a slim-down before it fails.`;
  return `::${j.level === 'over' ? 'error' : 'warning'} title=Size budget::${text}`;
}

export function summaryTable(judged: Judged[], warnRatio: number): string {
  return [
    `Warning from ${pct(warnRatio)} of a limit; over the limit fails.`,
    '',
    '| Budget | Size | Limit | Used | |',
    '|---|---|---|---|---|',
    ...judged.map(
      (j) =>
        `| ${j.name} | ${kb(j.bytes)} | ${kb(j.limitBytes)} | ${pct(j.used)} | ${MARK[j.level]} |`,
    ),
    '',
  ].join('\n');
}

/** Prints the report, annotations and summary; returns false when any budget is over. */
function report(title: string, readings: Reading[], fix: string): boolean {
  const ratio = toolConfig<{ warnAt: number }>('size-budgets.config.json').warnAt;
  const judged = readings.map((r) => judge(r, ratio));
  for (const j of judged) {
    console.log(
      `${MARK[j.level].padEnd(4)}  ${j.name}: ${kb(j.bytes)} of ${kb(j.limitBytes)} (${pct(j.used)})`,
    );
    const line = annotation(j, ratio, fix);
    if (line !== null) console.log(line);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `### ${title}\n\n${summaryTable(judged, ratio)}\n`);
  return judged.every((j) => j.level !== 'over');
}

/** The readings in size-limit's --json output. Every entry must have a limit. */
export function readings(json: string): Reading[] {
  return parseJson<{ name: string; size: number; sizeLimit?: number }[]>(json).map((entry) => {
    if (entry.sizeLimit === undefined) throw new Error(`No limit for "${entry.name}"`);
    return { name: entry.name, bytes: entry.size, limitBytes: entry.sizeLimit };
  });
}

/** size-limit exits 1 when a limit is passed; its JSON is still complete, so read it anyway. */
async function sizeLimitJson(dir: string): Promise<string> {
  try {
    const bin = resolve(dir, 'node_modules/.bin/size-limit');
    return (await promisify(execFile)(bin, ['--json'], { cwd: dir })).stdout;
  } catch (error) {
    const stdout: unknown = error instanceof Error ? Reflect.get(error, 'stdout') : undefined;
    if (typeof stdout === 'string' && stdout.trim().startsWith('[')) return stdout;
    throw error;
  }
}

/** The URLs in the Workbox precache manifest of a built sw.js. */
export const precacheUrls = (sw: string) =>
  [...sw.matchAll(/\burl:\s*["']([^"']+)["']/g)].map((match) => match[1] ?? '');

export async function precacheSize(dir: string): Promise<{ files: number; bytes: number }> {
  const urls = precacheUrls(await readFile(resolve(dir, 'sw.js'), 'utf8'));
  if (urls.length === 0) throw new Error(`No precache entries found in ${dir}/sw.js`);
  let bytes = 0;
  for (const url of urls) bytes += (await stat(resolve(dir, url))).size;
  return { files: urls.length, bytes };
}

export function targetGap(bytes: number, targetKb: number): string {
  const kbs = bytes / 1000;
  return kbs > targetKb
    ? `${(kbs - targetKb).toFixed(1)} kB over the ${targetKb} kB target`
    : `within the ${targetKb} kB target`;
}

const COMMANDS: Record<string, (dir: string | undefined) => Promise<boolean>> = {
  bundle: async (dir = resolve(REPO_ROOT, 'apps/web')) =>
    report(
      'Bundle size (brotli)',
      readings(await sizeLimitJson(resolve(dir))),
      'Find what grew (CI prints the start chunk sources below) and slim it down, or raise the ' +
        'limit in apps/web/.size-limit.json with a reason in the pull request.',
    ),
  precache: async (dir) => {
    if (dir === undefined) throw new Error('Usage: precache-size --dir <built app>');
    const { files, bytes } = await precacheSize(dir);
    // Limit and target in kB (1 kB = 1,000 bytes, as size-limit counts).
    const budget = toolConfig<{ limitKb: number; targetKb: number }>('precache-size.config.json');
    const name = `Precache (raw, ${files} files)`;
    const ok = report(
      'Precache size (raw)',
      [{ name, bytes, limitBytes: budget.limitKb * 1000 }],
      'Keep new assets out of the precache (workbox globPatterns in apps/web/pwa.config.ts) ' +
        'or raise limitKb in tools/ci/precache-size.config.json with a reason.',
    );
    console.log(targetGap(bytes, budget.targetKb));
    return ok;
  },
};

runIfMain(import.meta.url, async () => {
  const { values, positionals } = parseArgs({
    options: { dir: { type: 'string' } },
    allowPositionals: true,
  });
  const command = COMMANDS[positionals[0] ?? ''];
  if (command === undefined) throw new Error('Usage: size-budget.ts bundle|precache [--dir <dir>]');
  if (!(await command(values.dir))) process.exitCode = 1;
});
