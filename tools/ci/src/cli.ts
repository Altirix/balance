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

async function run(): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        dir: { type: 'string' },
        url: { type: 'string' },
        'static-only': { type: 'boolean', default: false },
        paths: { type: 'string' },
        src: { type: 'string' },
        config: { type: 'string' },
      },
      strict: true,
    }));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  if (values.dir !== undefined && values.url !== undefined) {
    throw new UsageError('use either --dir or --url, not both');
  }
  if (values.url !== undefined) {
    try {
      new URL(values.url);
    } catch {
      throw new UsageError(`invalid --url: ${values.url}`);
    }
  }
  if (values.dir !== undefined) {
    const ok = await stat(resolve(values.dir)).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!ok) throw new UsageError(`--dir is not a directory: ${values.dir}`);
  }

  const config = await loadConfig(values.config ? resolve(values.config) : DEFAULT_CONFIG_PATH);
  const sources = values.src ? values.src.split(',') : config.sourceGlobs;
  const paths = values.paths ? values.paths.split(',') : config.defaultPaths;
  const staticOnly = values['static-only'];
  const explicitTarget = values.dir !== undefined || values.url !== undefined;

  const hasSources = (await existingSources(REPO_ROOT, sources)).length > 0;
  if (!explicitTarget && !hasSources) {
    console.log('nothing to audit yet');
    return 0;
  }

  let failed = false;

  const findings = await staticScan(REPO_ROOT, sources, config.allowedOrigins);
  if (findings.length > 0) {
    failed = true;
    console.error('Static scan: third-party URLs in source');
    console.error(
      table([['file', 'line', 'url'], ...findings.map((f) => [f.file, String(f.line), f.url])]),
    );
  }

  if (!staticOnly && explicitTarget) {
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
    if (violations.length > 0) {
      failed = true;
      console.error('Runtime audit: requests to other origins (blocked)');
      console.error(
        table([
          ['page', 'request url', 'resource type'],
          ...violations.map((v) => [v.page, v.url, v.resourceType]),
        ]),
      );
    }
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
