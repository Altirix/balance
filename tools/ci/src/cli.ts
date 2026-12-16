import { parseArgs } from 'node:util';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_CONFIG_PATH, REPO_ROOT, loadConfig } from './config.js';
import { runtimeAudit } from './runtime-audit.js';
import type { Violation } from './runtime-audit.js';
import { startStaticServer } from './static-server.js';
import { existingSources, staticScan } from './static-scan.js';

const USAGE = `usage: tsx src/cli.ts [--dir <path> | --url <base>] [--static-only] [--paths /,/x]
                      [--src <path,path>] [--config <file>]`;

class UsageError extends Error {}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows.map((r) => r.map((cell, c) => cell.padEnd(widths[c] ?? 0)).join('  ')).join('\n');
}

const OPTIONS = {
  dir: { type: 'string' },
  url: { type: 'string' },
  'static-only': { type: 'boolean', default: false },
  paths: { type: 'string' },
  src: { type: 'string' },
  config: { type: 'string' },
} as const;

type Options = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; strict: true }>>['values'];

/** Reads and checks the command line; a bad option is a `UsageError`. */
async function readOptions(): Promise<Options> {
  let values: Options;
  try {
    ({ values } = parseArgs({ options: OPTIONS, strict: true }));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  if (values.dir !== undefined && values.url !== undefined) {
    throw new UsageError('use either --dir or --url, not both');
  }
  if (values.url !== undefined && !URL.canParse(values.url)) {
    throw new UsageError(`invalid --url: ${values.url}`);
  }
  if (values.dir !== undefined) {
    const ok = await stat(resolve(values.dir)).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!ok) throw new UsageError(`--dir is not a directory: ${values.dir}`);
  }
  return values;
}

/** Prints the third-party URLs found in source; true when there are any. */
async function staticScanFails(sources: string[], allowedOrigins: string[]): Promise<boolean> {
  const findings = await staticScan(REPO_ROOT, sources, allowedOrigins);
  if (findings.length === 0) return false;
  console.error('Static scan: third-party URLs in source');
  console.error(
    table([['file', 'line', 'url'], ...findings.map((f) => [f.file, String(f.line), f.url])]),
  );
  return true;
}

/** Loads each page of the site in a browser and prints requests to other origins. */
async function runtimeAuditFails(
  values: Options,
  paths: string[],
  config: Awaited<ReturnType<typeof loadConfig>>,
): Promise<boolean> {
  let violations: Violation[];
  const server = values.dir !== undefined ? await startStaticServer(values.dir) : null;
  try {
    violations = await runtimeAudit({
      baseUrl: server?.url ?? values.url!,
      paths,
      allowedOrigins: config.allowedOrigins,
      settleMs: config.settleMs,
    });
  } finally {
    await server?.close();
  }
  if (violations.length === 0) return false;
  console.error('Runtime audit: requests to other origins (blocked)');
  console.error(
    table([
      ['page', 'request url', 'resource type'],
      ...violations.map((v) => [v.page, v.url, v.resourceType]),
    ]),
  );
  return true;
}

async function run(): Promise<number> {
  const values = await readOptions();
  const config = await loadConfig(values.config ? resolve(values.config) : DEFAULT_CONFIG_PATH);
  const sources = values.src ? values.src.split(',') : config.sourceGlobs;
  const paths = values.paths ? values.paths.split(',') : config.defaultPaths;
  const explicitTarget = values.dir !== undefined || values.url !== undefined;

  const hasSources = (await existingSources(REPO_ROOT, sources)).length > 0;
  if (!explicitTarget && !hasSources) {
    console.log('nothing to audit yet');
    return 0;
  }

  let failed = await staticScanFails(sources, config.allowedOrigins);
  if (!values['static-only'] && explicitTarget) {
    failed = (await runtimeAuditFails(values, paths, config)) || failed;
  }

  if (!failed) console.log('request audit: clean');
  return failed ? 1 : 0;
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
