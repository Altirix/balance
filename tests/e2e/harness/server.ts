/**
 * Test servers, run as one child process of the global setup (through tsx, so the TypeScript
 * sources of @balance/api load as they are):
 *  1. the real API app on PGlite (in memory) with the real migrations and test limits, and the
 *     live update streams on the LISTEN of PGlite;
 *  2. a control server (127.0.0.1, test only, never in apps/api) that runs one tick of the
 *     recurring worker against the same database with a clock that the test chooses, and turns
 *     the demo group on, off, or resets it;
 *  3. a static server for the built web app that proxies /v1 to the API, with the real
 *     security headers. The browser sees one origin, as in production.
 * Prints one JSON line with the three ports, then runs until it is killed.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import {
  createApp,
  createScanService,
  createSourceHeadListener,
  createStreamHub,
  dbSchema,
  migrateConnection,
  parseLimits,
  readerFromAnswers,
  SCAN_MAX_PHOTOS,
  ScanRuntimeError,
  streamSettings,
  type Database,
  type ScanRuntime,
  type ScanService,
} from '@balance/api';
import {
  createFoldingStateLoader,
  createObjectStorage,
  removeDemoGroup,
  resetDemoGroup,
} from '@balance/api/store';
import { runTick, silentLog } from '../../../apps/worker/src/index.ts';
import { upsertSnapshots } from '../../../apps/worker/src/rates/index.ts';
import {
  startControlServer,
  type DemoControl,
  type ScanCall,
  type ScanControl,
} from './control-server.ts';
import { listenFetchApp } from './node-adapter.ts';
import { LIMITS_FILE, SECURITY_HEADERS_FILE, WEB_DIST } from './paths.ts';
import { readCaddyHeaders } from './security-headers.ts';
import { startStaticServer } from './static-server.ts';

/** A model answer with no receipt in it: what the fake provider says until a test sets another. */
const EMPTY_SCAN_ANSWER =
  '{"currency":null,"items":[],"tax":null,"tip":null,"discount":null,"total":null}';

/**
 * The fake scan provider of the harness. No model and no network. The scan is OFF until a
 * test turns it on through the control server (`POST /scan`), so the routes answer 404 and
 * `GET /v1/scan/status` says `enabled: false` in every other test.
 */
function createFakeScan() {
  const idle = {
    answer: null,
    failure: null,
    delayMs: 0,
    provider: 'example',
    maxPhotos: 1,
  } as const;
  const state: Required<ScanControl> = { on: false, ...idle };
  const calls: ScanCall[] = [];
  const runtime: ScanRuntime = {
    // The runtime takes as many photos as the shared cap. The wrapper of the service reports the
    // number a test chose, so the route enforces it.
    maxPhotos: SCAN_MAX_PHOTOS,
    async infer(images, signal) {
      calls.push({ mimes: images.map((i) => i.mime), sizes: images.map((i) => i.bytes.length) });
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
    if (control.on === false) Object.assign(state, idle);
    if (control.on !== undefined) calls.length = 0;
    for (const [key, value] of Object.entries(control)) {
      if (value !== undefined) (state as Record<string, unknown>)[key] = value;
    }
  };
  return {
    runtime,
    enabled: () => state.on,
    provider: () => state.provider,
    // As the real Claude API provider says; a server that reads the photos itself names nobody.
    sentTo: () => (state.provider === 'anthropic' ? "Anthropic's Claude API" : null),
    maxPhotos: () => Math.max(1, Math.min(state.maxPhotos, SCAN_MAX_PHOTOS)),
    calls: () => [...calls],
    set,
  };
}

async function main(): Promise<void> {
  const client = new PGlite();
  const pg = drizzle(client, { schema: dbSchema });
  await migrateConnection(client);

  const limits = parseLimits(readFileSync(LIMITS_FILE, 'utf8'));
  // Live update streams hear new heads through LISTEN on the same PGlite database, as the API
  // does on Postgres. Worker ticks of the control server append there too.
  const streamHub = createStreamHub({
    db: pg as unknown as Database,
    settings: streamSettings(limits.stream),
    listener: createSourceHeadListener(client),
  });
  const fakeScan = createFakeScan();
  // The demo group switch (D36). Off until a test turns it on through the control server, so the
  // start page of every other test has no demo entry.
  let demoOn = false;
  const realScan = createScanService({
    reader: readerFromAnswers(fakeScan.runtime),
    provider: 'example',
    settings: { timeoutMs: 15_000, concurrency: 1, queueLength: 4 },
    limits: limits.scan,
    maxTrackedKeys: limits.rate.maxTrackedKeys,
    enabled: fakeScan.enabled,
  });
  // What the status says, and the photo count the route allows, follow the test's control.
  const scan: ScanService = {
    ...realScan,
    provider: fakeScan.provider,
    sentTo: fakeScan.sentTo,
    maxPhotos: fakeScan.maxPhotos,
  };
  const app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'e2e' },
    limits,
    scan,
    streamHub,
    // Attachment files live in memory for the run (the routes exist only with a storage).
    storage: await createObjectStorage({ driver: 'memory' }),
    demo: { enabled: () => demoOn },
    push: true,
    // Both Drizzle drivers extend PgDatabase. The API store code is the same for both.
    db: pg as unknown as Database,
    onUnhandledError: (err) => console.error(`api unhandled error: ${err.name}`),
  });
  const api = await listenFetchApp(app);

  // The worker has its own state loader, as in production, where it is another process.
  const loader = createFoldingStateLoader();
  const control = await startControlServer(
    (now, group) =>
      runTick(
        { db: pg as unknown as Database, loader, batchSize: 50, log: silentLog, onlyGroup: group },
        now,
      ),
    // Test-only: rates that the rate job of the worker would have stored (base EUR).
    (days) =>
      upsertSnapshots(
        pg as unknown as Database,
        Object.entries(days).map(([date, rates]) => ({ base: 'EUR', date, rates })),
        'e2e',
        new Date(),
      ),
    fakeScan.set,
    fakeScan.calls,
    {
      // Turned off, the demo group goes too, as `balance-admin demo remove` does.
      async set(on) {
        demoOn = on;
        if (!on) await removeDemoGroup(pg as unknown as Database);
      },
      // A reset now, as `balance-admin demo reset` does, with the loader of the worker.
      async reset() {
        const out = await resetDemoGroup({ db: pg as unknown as Database, loader, limits }, 'now');
        return { groupId: out.demo.groupId, replaced: out.replaced };
      },
    } satisfies DemoControl,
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
