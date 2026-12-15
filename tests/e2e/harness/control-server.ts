import { createServer, type IncomingMessage, type Server } from 'node:http';
import { listenLocal } from '@balance/tools-ci/static-server';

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
 *   POST /tick?now=2026-12-04T12:00:00Z&group=<id>   runs one recurring worker tick with that
 *                 clock, for the bills of that group only (parallel tests share the database)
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
  tick: (now: Date, group: string) => Promise<TickResult>,
  seedRates?: (days: Record<string, Record<string, string>>) => Promise<number>,
  setScan?: (control: ScanControl) => void,
  scanCalls?: () => ScanCall[],
  demo?: DemoControl,
): Promise<{ server: Server; port: number }> {
  const body = async <T>(req: IncomingMessage): Promise<T> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  };
  // "METHOD /path" to the JSON answer. Only the controls this run passed get a route.
  type Route = (req: IncomingMessage) => Promise<unknown>;
  const routes = new Map<string, Route>();
  if (seedRates !== undefined) {
    routes.set('POST /rates', async (req) => {
      const days = await body<Record<string, Record<string, string>>>(req);
      return { rows: await seedRates(days) };
    });
  }
  if (scanCalls !== undefined) routes.set('GET /scan', async () => ({ calls: scanCalls() }));
  if (setScan !== undefined) {
    routes.set('POST /scan', async (req) => {
      setScan(await body<ScanControl>(req));
      return {};
    });
  }
  if (demo !== undefined) {
    routes.set('POST /demo', async (req) => {
      await demo.set((await body<{ on?: unknown }>(req)).on === true);
      return {};
    });
    routes.set('POST /demo/reset', () => demo.reset());
  }

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const route = routes.get(`${req.method} ${url.pathname}`);
        const now = new Date(url.searchParams.get('now') ?? '');
        const group = url.searchParams.get('group') ?? '';
        const isTick = req.method === 'POST' && url.pathname === '/tick';
        if (route === undefined && (!isTick || Number.isNaN(now.getTime()) || group === '')) {
          res.writeHead(400, { 'content-type': 'text/plain' });
          res.end('POST /tick?now=<ISO time>&group=<group ID>');
          return;
        }
        const answer = route === undefined ? await tick(now, group) : await route(req);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('tick failed');
      }
    })();
  });
  return { server, port: await listenLocal(server) };
}
