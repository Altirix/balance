import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What a test sees of one worker tick. */
export interface TickResult {
  bills: number;
  posted: number;
  skipped: number;
  failures: { code: string }[];
}

/** What a test may set for the fake scan runtime of the harness. Every field is optional. */
export interface ScanControl {
  /** Turn the scan on or off. Off is the default: the scan routes answer 404. */
  on?: boolean;
  /** The text that the fake model returns: a model answer such as `{"items":[]}`. */
  answer?: string | null;
  /** A reason code: the fake runtime then fails the job with it, for example `runtime_error`. */
  failure?: string | null;
  /** Milliseconds that the fake runtime waits before it answers, to keep a job running. */
  delayMs?: number;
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
 *   POST /scan    body {"on": true, "answer": "<model text>", "failure": null, "delayMs": 0}
 *                 sets the fake scan runtime (M5). The scan is OFF until a test turns it on, and
 *                 no real model is ever called. A body of {} changes nothing; {"on": false}
 *                 turns the scan off and clears the canned answer.
 */
export async function startControlServer(
  tick: (now: Date) => Promise<TickResult>,
  seedRates?: (days: Record<string, Record<string, string>>) => Promise<number>,
  setScan?: (control: ScanControl) => void,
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
        if (req.method === 'POST' && url.pathname === '/scan' && setScan !== undefined) {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          setScan(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ScanControl);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{}');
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
