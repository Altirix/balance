import { parseArgs } from 'node:util';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { toolConfig, type AuditConfig } from './config.js';
import { runtimeAudit } from './runtime-audit.js';
import { startStaticServer } from './static-server.js';

/*
 * Request audit: loads each page of the built app (--dir) or of a running site (--url) in
 * Chromium and fails on any request to another origin. Third-party addresses in the source are
 * the privacy guard's job (test/privacy-guards.test.ts).
 */

const USAGE = 'usage: tsx src/cli.ts --dir <path> | --url <base>';

class UsageError extends Error {}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows.map((r) => r.map((cell, c) => cell.padEnd(widths[c] ?? 0)).join('  ')).join('\n');
}

/** The site to audit: exactly one of `dir` and `url`. A bad option is a `UsageError`. */
async function readTarget(): Promise<{ dir?: string; url?: string }> {
  let values: { dir?: string; url?: string };
  try {
    ({ values } = parseArgs({
      options: { dir: { type: 'string' }, url: { type: 'string' } },
      strict: true,
    }));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { dir, url } = values;
  if ((dir === undefined) === (url === undefined)) throw new UsageError('use --dir or --url');
  if (url !== undefined && !URL.canParse(url)) throw new UsageError(`invalid --url: ${url}`);
  if (dir !== undefined) {
    const ok = await stat(resolve(dir)).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!ok) throw new UsageError(`--dir is not a directory: ${dir}`);
  }
  return values;
}

async function run(): Promise<number> {
  const { dir, url } = await readTarget();
  const config = toolConfig<AuditConfig>('request-audit.config.json');
  const server = dir === undefined ? null : await startStaticServer(dir);
  let violations;
  try {
    violations = await runtimeAudit({
      baseUrl: server?.url ?? url!,
      paths: config.defaultPaths,
      allowedOrigins: config.allowedOrigins,
      settleMs: config.settleMs,
    });
  } finally {
    await server?.close();
  }
  if (violations.length === 0) {
    console.log('request audit: clean');
    return 0;
  }
  console.error('Runtime audit: requests to other origins (blocked)');
  console.error(
    table([
      ['page', 'request url', 'resource type'],
      ...violations.map((v) => [v.page, v.url, v.resourceType]),
    ]),
  );
  return 1;
}

run().then(
  (code) => process.exit(code),
  (e: unknown) => {
    if (e instanceof UsageError) {
      console.error(`${e.message}\n${USAGE}`);
      process.exit(2);
    }
    console.error(e);
    process.exit(1);
  },
);
