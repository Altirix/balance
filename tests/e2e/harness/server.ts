/**
 * Test servers, run as one child process of the global setup (through tsx, so the TypeScript
 * sources of @balance/api load as they are):
 *  1. the real API app on PGlite (in memory) with the real migrations and test limits, and the
 *     live update streams on the LISTEN of PGlite;
 *  2. a control server (127.0.0.1, test only, never in apps/api) that runs one tick of the
 *     recurring worker against the same database with a clock that the test chooses;
 *  3. a static server for the built web app that proxies /v1 to the API, with the real
 *     security headers. The browser sees one origin, as in production.
 * Prints one JSON line with the three ports, then runs until it is killed.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import {
  createApp,
  createScanService,
  createSourceHeadListener,
  createStreamHub,
  dbSchema,
  MIGRATIONS_FOLDER,
  parseLimits,
  ScanRuntimeError,
  streamSettings,
  type Database,
  type ScanRuntime,
} from '@balance/api';
import { createFoldingStateLoader, createObjectStorage } from '@balance/api/store';
import { runTick, silentLog } from '../../../apps/worker/src/index.ts';
import { upsertSnapshots } from '../../../apps/worker/src/rates/index.ts';
import { startControlServer, type ScanControl } from './control-server.ts';
import { listenFetchApp } from './node-adapter.ts';
import { LIMITS_FILE, SECURITY_HEADERS_FILE, WEB_DIST } from './paths.ts';
import { readCaddyHeaders } from './security-headers.ts';
import { startStaticServer } from './static-server.ts';

/** A model answer with no receipt in it: what the fake runtime says until a test sets another. */
const EMPTY_SCAN_ANSWER =
  '{"currency":null,"items":[],"tax":null,"tip":null,"discount":null,"total":null}';

/**
 * The fake scan runtime of the harness (M5). No model and no network. The scan is OFF until a
 * test turns it on through the control server (`POST /scan`), so the routes answer 404 and
 * `GET /v1/scan/status` says `enabled: false` in every other test.
 */
function createFakeScan() {
  const state: Required<ScanControl> = { on: false, answer: null, failure: null, delayMs: 0 };
  const runtime: ScanRuntime = {
    async infer(_image, signal) {
      if (state.delayMs > 0) {
        await new Promise<void>((ok, fail) => {
          const timer = setTimeout(ok, state.delayMs);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            fail(new DOMException('aborted', 'AbortError'));
          });
        });
      }
      if (state.failure !== null) {
        throw new ScanRuntimeError(
          state.failure as ConstructorParameters<typeof ScanRuntimeError>[0],
        );
      }
      return state.answer ?? EMPTY_SCAN_ANSWER;
    },
  };
  const set = (control: ScanControl): void => {
    if (control.on === false) Object.assign(state, { answer: null, failure: null, delayMs: 0 });
    for (const [key, value] of Object.entries(control)) {
      if (value !== undefined) (state as Record<string, unknown>)[key] = value;
    }
  };
  return { runtime, enabled: () => state.on, set };
}

async function main(): Promise<void> {
  const client = new PGlite();
  const pg = drizzle(client, { schema: dbSchema });
  await migrate(pg, { migrationsFolder: MIGRATIONS_FOLDER });

  const limits = parseLimits(readFileSync(LIMITS_FILE, 'utf8'));
  // Live update streams hear new heads through LISTEN on the same PGlite database, as the API
  // does on Postgres. Worker ticks of the control server append there too.
  const streamHub = createStreamHub({
    db: pg as unknown as Database,
    settings: streamSettings(limits.stream),
    listener: createSourceHeadListener(client),
  });
  const fakeScan = createFakeScan();
  const scan = createScanService({
    runtime: fakeScan.runtime,
    settings: { timeoutMs: 15_000, concurrency: 1, queueLength: 4 },
    limits: limits.scan,
    maxTrackedKeys: limits.rate.maxTrackedKeys,
    enabled: fakeScan.enabled,
  });
  const app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'e2e' },
    limits,
    scan,
    streamHub,
    // Attachment files live in memory for the run (the routes exist only with a storage).
    storage: await createObjectStorage({ driver: 'memory' }),
    // Both Drizzle drivers extend PgDatabase. The API store code is the same for both.
    db: pg as unknown as Database,
    onUnhandledError: (err) => console.error(`api unhandled error: ${err.name}`),
  });
  const api = await listenFetchApp(app);

  // The worker has its own state loader, as in production, where it is another process.
  const loader = createFoldingStateLoader();
  const control = await startControlServer(
    (now) => runTick({ db: pg as unknown as Database, loader, batchSize: 50, log: silentLog }, now),
    // Test-only: rates that the rate job of the worker would have stored (base EUR).
    (days) =>
      upsertSnapshots(
        pg as unknown as Database,
        Object.entries(days).map(([date, rates]) => ({ base: 'EUR', date, rates })),
        'e2e',
        new Date(),
      ),
    fakeScan.set,
  );

  const headers = readCaddyHeaders(SECURITY_HEADERS_FILE);
  const web = await startStaticServer({
    root: WEB_DIST,
    headers: headers.set,
    removeHeaders: headers.removed,
    apiPort: api.port,
  });

  console.log(JSON.stringify({ web: web.port, api: api.port, control: control.port }));
  const stop = () => process.exit(0);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
