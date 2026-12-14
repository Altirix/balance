/*
 * Request audit: loads each page of the built app (--dir) or of a running site (--url) in
 * Chromium and fails on any request to another origin. Third-party addresses in the source are
 * the privacy guard's job (test/privacy-guards.test.ts).
 * Usage: tsx src/request-audit.ts --dir <path> | --url <base>
 */
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { chromiumLaunchOptions } from './chromium.js';
import { runIfMain, toolConfig } from './config.js';
import { startStaticServer } from './static-server.js';

/** One request that left the page origin and the allowlist. */
export interface Violation {
  page: string;
  url: string;
  /** Playwright resource type, or "websocket". */
  resourceType: string;
}

export interface RuntimeAuditOptions {
  /** Base URL of the app, such as http://127.0.0.1:4173 */
  baseUrl: string;
  /** Page paths to open, such as ["/", "/g"]. */
  paths: string[];
  /** Origins allowed besides the base origin. */
  allowedOrigins: string[];
  /** Extra wait after network idle, in milliseconds. */
  settleMs: number;
}

const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:']);

/** Map a request URL to the origin used for comparison (ws is treated as http). */
function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (LOCAL_SCHEMES.has(u.protocol)) return null;
    if (u.protocol === 'ws:') u.protocol = 'http:';
    if (u.protocol === 'wss:') u.protocol = 'https:';
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * Open each path in Chromium and collect requests to disallowed origins.
 * Those requests are aborted by route interception, so no outside host is contacted.
 * Blocked requests are found because the route handler sees every request (also from
 * service workers) before it is sent; WebSockets are found through routeWebSocket.
 */
export async function runtimeAudit(options: AuditOptions): Promise<Violation[]> {
  const allowed = new Set([new URL(options.baseUrl).origin, ...options.allowedOrigins]);
  const isBlocked = (url: string): boolean => {
    const origin = originOf(url);
    return origin !== null && !allowed.has(origin);
  };

  const browser = await chromium.launch(chromiumLaunchOptions());
  const violations: Violation[] = [];
  const seen = new Set<string>();
  try {
    for (const path of options.paths) {
      const context = await browser.newContext();
      const record = (url: string, resourceType: string): void => {
        const key = `${path}\n${resourceType}\n${url}`;
        if (seen.has(key)) return;
        seen.add(key);
        violations.push({ page: path, url, resourceType });
      };
      await context.route(
        (url) => isBlocked(url.href),
        async (route) => {
          record(route.request().url(), route.request().resourceType());
          await route.abort('blockedbyclient');
        },
      );
      await context.routeWebSocket(
        (url) => isBlocked(url.href),
        async (ws) => {
          record(ws.url(), 'websocket');
          await ws.close();
        },
      );
      const page = await context.newPage();
      // Requests that never reach a route (should not happen) are still recorded.
      context.on('request', (req) => {
        if (isBlocked(req.url())) record(req.url(), req.resourceType());
      });
      try {
        await page.goto(new URL(path, options.baseUrl).href, {
          waitUntil: 'networkidle',
          timeout: 15_000,
        });
        await page.waitForTimeout(options.settleMs);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return violations;
}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
  return rows.map((r) => r.map((cell, c) => cell.padEnd(widths[c] ?? 0)).join('  ')).join('\n');
}

/** The site to audit: exactly one of `dir` and `url`. Throws a usage message otherwise. */
async function readTarget(): Promise<{ dir?: string; url?: string }> {
  const { values } = parseArgs({ options: { dir: { type: 'string' }, url: { type: 'string' } } });
  const { dir, url } = values;
  let problem: string | undefined;
  if ((dir === undefined) === (url === undefined)) problem = 'use --dir or --url';
  else if (url !== undefined && !URL.canParse(url)) problem = `invalid --url: ${url}`;
  else if (
    dir !== undefined &&
    !(await stat(resolve(dir)).then(
      (s) => s.isDirectory(),
      () => false,
    ))
  ) {
    problem = `--dir is not a directory: ${dir}`;
  }
  if (problem !== undefined) {
    console.error(`${problem}\nusage: tsx src/request-audit.ts --dir <path> | --url <base>`);
    process.exit(2);
  }
  return values;
}

async function main(): Promise<void> {
  const { dir, url } = await readTarget();
  const config = toolConfig<Omit<AuditOptions, 'baseUrl'> & { defaultPaths: string[] }>(
    'request-audit.config.json',
  );
  const server = dir === undefined ? null : await startStaticServer(dir);
  let violations;
  try {
    violations = await runtimeAudit({
      ...config,
      paths: config.defaultPaths,
      baseUrl: server?.url ?? url!,
    });
  } finally {
    await server?.close();
  }
  if (violations.length === 0) {
    console.log('request audit: clean');
    return;
  }
  console.error('Runtime audit: requests to other origins (blocked)');
  const rows = violations.map((v) => [v.page, v.url, v.resourceType]);
  console.error(table([['page', 'request url', 'resource type'], ...rows]));
  process.exitCode = 1;
}

runIfMain(import.meta.url, main);
