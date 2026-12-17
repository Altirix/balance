/*
 * Precache size: the raw total of the files the service worker (dist/sw.js) downloads on
 * install. Limit and target in precache-size.config.json; warns near the limit like the
 * bundle budgets (size-budget.ts) and reports the gap to the target.
 * Usage: tsx src/precache-size.ts --dir <built app>
 */
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runIfMain, toolConfig } from './config.js';
import { judge, report, warnAt } from './size-budget.js';

interface PrecacheBudget {
  /** CI fails above this, in kB (1 kB = 1,000 bytes, as size-limit counts). */
  limitKb: number;
  /** Where the precache should get to, in kB. */
  targetKb: number;
}

/** The URLs in the Workbox precache manifest of a built sw.js. */
export function precacheUrls(sw: string): string[] {
  return [...sw.matchAll(/\burl:\s*["']([^"']+)["']/g)].map((match) => match[1] ?? '');
}

export async function precacheSize(dir: string): Promise<{ files: number; bytes: number }> {
  const urls = precacheUrls(await readFile(resolve(dir, 'sw.js'), 'utf8'));
  if (urls.length === 0) throw new Error(`No precache entries found in ${dir}/sw.js`);
  let bytes = 0;
  for (const url of urls) bytes += (await stat(resolve(dir, url))).size;
  return { files: urls.length, bytes };
}

/** The gap to the target, for the log. */
export function targetGap(bytes: number, targetKb: number): string {
  const kb = bytes / 1000;
  return kb > targetKb
    ? `${(kb - targetKb).toFixed(1)} kB over the ${targetKb} kB target`
    : `within the ${targetKb} kB target`;
}

runIfMain(import.meta.url, async () => {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  if (values.dir === undefined) throw new Error('Usage: precache-size --dir <built app>');
  const { files, bytes } = await precacheSize(values.dir);
  const budget = toolConfig<PrecacheBudget>('precache-size.config.json');
  const ratio = warnAt();
  const judged = judge(
    { name: `Precache (raw, ${files} files)`, bytes, limitBytes: budget.limitKb * 1000 },
    ratio,
  );
  const fix =
    'Keep new assets out of the precache (workbox globPatterns in apps/web/pwa.config.ts) ' +
    'or raise limitKb in tools/ci/precache-size.config.json with a reason.';
  const ok = report('Precache size (raw)', [judged], ratio, fix);
  console.log(targetGap(bytes, budget.targetKb));
  if (!ok) process.exitCode = 1;
});
