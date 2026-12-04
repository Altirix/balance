import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What a test sees of one worker tick. */
export interface TickResult {
  bills: number;
  posted: number;
  skipped: number;
  failures: { code: string }[];
}

/**
 * Test-only control server. It lives in the harness process next to the real API and is never
 * part of apps/api. It listens on 127.0.0.1 only, and the static server does not proxy it, so a
 * page under test cannot reach it.
 *
 *   POST /tick?now=2026-12-04T12:00:00Z   runs one recurring worker tick with that clock
 *   POST /rates   body {"2026-12-04": {"GBP": "0.8571"}, ...}   stores provider rates (base EUR)
 *                 for those days in the rate table of the API, as the rate job of the worker
 *                 would. The rates route of the API then serves them.
 */
export async function startControlServer(
  tick: (now: Date) => Promise<TickResult>,
  seedRates?: (days: Record<string, Record<string, string>>) => Promise<number>,
): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'POST' && url.pathname === '/rates' && seedRates !== undefined) {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const days = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
            string,
            Record<string, string>
          >;
          const rows = await seedRates(days);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ rows }));
          return;
        }
        const now = new Date(url.searchParams.get('now') ?? '');
        if (req.method !== 'POST' || url.pathname !== '/tick' || Number.isNaN(now.getTime())) {
          res.writeHead(400, { 'content-type': 'text/plain' });
          res.end('POST /tick?now=<ISO time>');
          return;
        }
        const report = await tick(now);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(report));
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('tick failed');
      }
    })();
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return { server, port: (server.address() as AddressInfo).port };
}
