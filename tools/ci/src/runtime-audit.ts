import { chromium } from 'playwright';
import { chromiumLaunchOptions } from './chromium.js';

/** One request that left the page origin and the allowlist. */
export interface Violation {
  /** Page path being audited. */
  page: string;
  /** The offending request URL. */
  url: string;
  /** Playwright resource type, or "websocket". */
  resourceType: string;
}

/** Options for runtimeAudit. */
export interface RuntimeAuditOptions {
  /** Base URL of the app, such as http://127.0.0.1:4173 */
  baseUrl: string;
  /** Paths to open, such as ["/", "/g"]. */
  paths: string[];
  /** Allowed extra origins. The base origin is always allowed. */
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
export async function runtimeAudit(options: RuntimeAuditOptions): Promise<Violation[]> {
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
