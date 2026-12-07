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
  /** Who the status says reads the photos. Default `example`: any provider but the Claude API. */
  provider?: 'example' | 'anthropic';
  /** Photos that one scan takes, as the status says (1 to 12). Default 1. */
  maxPhotos?: number;
}

/** The demo group switch of the harness (D36). */
export interface DemoControl {
  /** Turns the demo group on or off. Off also removes the demo group. */
  set(on: boolean): Promise<void>;
  /** Replaces the demo group now, as the operator tool does. */
  reset(): Promise<{ groupId: string; replaced: string | null }>;
}

/** What the fake runtime saw of one scan: only counts and types, never the picture. */
export interface ScanCall {
  mimes: string[];
  sizes: number[];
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
 *                 sets the fake scan runtime. The scan is OFF until a test turns it on, and
 *                 no real model is ever called. A body of {} changes nothing; {"on": false}
 *                 turns the scan off and clears the canned answer. `provider` and `maxPhotos`
 *                 change what the status says (the defaults are `example` and 1).
 *   GET /scan     the photos of each scan that the fake runtime read since the scan was last
 *                 set: {"calls": [{"mimes": [...], "sizes": [...]}]}.
 *   POST /demo    body {"on": true}   turns the demo group on (D36); {"on": false} turns it off
 *                 and removes the demo group. Off is the default.
 *   POST /demo/reset   replaces the demo group now: {"groupId": "...", "replaced": "..."}.
 */
export async function startControlServer(
  tick: (now: Date) => Promise<TickResult>,
  seedRates?: (days: Record<string, Record<string, string>>) => Promise<number>,
  setScan?: (control: ScanControl) => void,
  scanCalls?: () => ScanCall[],
  demo?: DemoControl,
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
        if (req.method === 'GET' && url.pathname === '/scan' && scanCalls !== undefined) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ calls: scanCalls() }));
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
        if (req.method === 'POST' && url.pathname === '/demo' && demo !== undefined) {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { on?: unknown };
          await demo.set(body.on === true);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        }
        if (req.method === 'POST' && url.pathname === '/demo/reset' && demo !== undefined) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(await demo.reset()));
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
