/*
 * Bundle size: runs size-limit in the web app (hard limits in apps/web/.size-limit.json,
 * brotli sizes) and reports each entry through the two-tier budget (size-budget.ts).
 * Usage: tsx src/bundle-size.ts [--dir <web app folder>]
 */
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { REPO_ROOT, runIfMain } from './config.js';
import { judge, report, warnAt, type Reading } from './size-budget.js';

interface SizeLimitEntry {
  name: string;
  size: number;
  sizeLimit?: number;
}

/** The readings in size-limit's --json output. Every entry must have a limit. */
export function readings(json: string): Reading[] {
  const entries = JSON.parse(json) as SizeLimitEntry[];
  return entries.map((entry) => {
    if (entry.sizeLimit === undefined) throw new Error(`No limit for "${entry.name}"`);
    return { name: entry.name, bytes: entry.size, limitBytes: entry.sizeLimit };
  });
}

/** size-limit exits 1 when a limit is passed; its JSON is still complete, so read it anyway. */
async function sizeLimitJson(dir: string): Promise<string> {
  const run = promisify(execFile);
  const bin = resolve(dir, 'node_modules/.bin/size-limit');
  try {
    return (await run(bin, ['--json'], { cwd: dir })).stdout;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (stdout?.trim().startsWith('[')) return stdout;
    throw error;
  }
}

runIfMain(import.meta.url, async () => {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  const dir = resolve(values.dir ?? resolve(REPO_ROOT, 'apps/web'));
  const ratio = warnAt();
  const judged = readings(await sizeLimitJson(dir)).map((r) => judge(r, ratio));
  const fix =
    'Find what grew (CI prints the start chunk sources below) and slim it down, or raise the ' +
    'limit in apps/web/.size-limit.json with a reason in the pull request.';
  if (!report('Bundle size (brotli)', judged, ratio, fix)) process.exitCode = 1;
});
