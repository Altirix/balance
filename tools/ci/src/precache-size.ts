/*
 * Precache size: the raw total of the files the service worker (dist/sw.js) downloads on
 * install. Fails above the limit in precache-size.config.json and reports the gap to the target.
 * Usage: tsx src/precache-size.ts --dir <built app>
 */
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runIfMain, toolConfig } from './config.js';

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

/** The report line, and whether the size is within the limit. */
export function checkPrecache(bytes: number, files: number, budget: PrecacheBudget) {
  const kb = bytes / 1000;
  const size = `Precache: ${kb.toFixed(1)} kB in ${files} files`;
  const target =
    kb > budget.targetKb
      ? `${(kb - budget.targetKb).toFixed(1)} kB over the ${budget.targetKb} kB target`
      : `within the ${budget.targetKb} kB target`;
  if (kb > budget.limitKb) {
    return {
      ok: false,
      message:
        `${size}, over the ${budget.limitKb} kB limit (${target}). ` +
        'Keep new assets out of the precache (workbox globPatterns in apps/web/pwa.config.ts) ' +
        'or raise limitKb in tools/ci/precache-size.config.json with a reason.',
    };
  }
  return { ok: true, message: `${size}, under the ${budget.limitKb} kB limit (${target}).` };
}

runIfMain(import.meta.url, async () => {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  if (values.dir === undefined) throw new Error('Usage: precache-size --dir <built app>');
  const { files, bytes } = await precacheSize(values.dir);
  const result = checkPrecache(
    bytes,
    files,
    toolConfig<PrecacheBudget>('precache-size.config.json'),
  );
  console[result.ok ? 'log' : 'error'](result.message);
  if (!result.ok) process.exitCode = 1;
});
