import {
  ConfigError,
  createDbClient,
  createObjectStorage,
  createFoldingStateLoader,
  createInstanceGuard,
  loadLimits,
  logMigrationReport,
  migrationErrorLabel,
  runMigrations,
} from '@balance/api/store';
import { createAttachmentGc } from './attachments/gc';
import { loadWorkerConfig } from './config';
import { createDemoJob } from './demo/job';
import { makeLog } from './log';
import { createFrankfurterProvider } from './rates/frankfurter';
import { createRateJob } from './rates/job';
import { createResetJob } from './resets/job';
import { createRetentionJob } from './retention/job';
import { createWorker, heartbeatFile } from './worker';

/** Database connections of the worker: it posts one bill at a time. */
const WORKER_DB_CONNECTIONS = 2;

/** Milliseconds a shutdown may take before the process exits anyway. */
const SHUTDOWN_TIMEOUT_MS = 30_000;

async function main(): Promise<void> {
  let config;
  let limits;
  try {
    config = loadWorkerConfig();
    limits = loadLimits(config.limitsFile);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const log = makeLog(config.logLevel);
  const dbClient = createDbClient(config, WORKER_DB_CONNECTIONS);
  // Same migrations as the API, under the same lock: the worker can start before the API.
  logMigrationReport(await runMigrations(dbClient.pool), log, 'applied');

  const gc = config.attachmentGc;
  const retention = limits.retention.enabled ? config.retention : null;
  const loader = createFoldingStateLoader();
  const worker = createWorker({
    db: dbClient.db,
    loader,
    quota: limits.quota,
    instance: createInstanceGuard({ quota: limits.quota }),
    batchSize: config.batchSize,
    intervalMs: config.tickSeconds * 1000,
    now: () => new Date(),
    log,
    resets: createResetJob({ db: dbClient.db, loader, log }),
    ...(config.ratesEnabled
      ? {
          rates: createRateJob({
            db: dbClient.db,
            provider: createFrankfurterProvider({
              url: config.ratesProviderUrl,
              referenceProvider: config.ratesReferenceProvider,
              fallback: config.ratesFallback,
              onFallbackError: (code) => log('warn', `rate fallback failed: ${code}`),
            }),
            log,
            backfillDays: config.ratesBackfillDays,
            publishAt: config.ratesPublishAt,
            maxDailyMoveFactor: limits.rateFetch.maxDailyMoveFactor,
          }),
        }
      : {}),
    ...(gc === null
      ? {}
      : {
          attachments: createAttachmentGc({
            db: dbClient.db,
            // Opened by the first run, not here: an unreachable store must not stop the bills.
            storage: () => createObjectStorage(gc.objectStorage),
            graceSeconds: gc.graceSeconds,
            batchSize: gc.batchSize,
            maxBatches: gc.maxBatches,
            log,
          }),
        }),
    ...(retention === null
      ? {}
      : {
          retention: createRetentionJob({
            db: dbClient.db,
            storage: () => createObjectStorage(retention.objectStorage),
            settings: limits.retention,
            log,
          }),
        }),
    ...(config.demoGroup
      ? {
          demo: createDemoJob({ db: dbClient.db, loader, limits, log }),
        }
      : {}),
    ...(config.healthFile === null ? {} : { onTick: heartbeatFile(config.healthFile) }),
  });
  worker.start();
  log(
    'info',
    `worker started, tick every ${config.tickSeconds} seconds, demo group ${config.demoGroup ? 'on' : 'off'}`,
  );

  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    log('info', `received ${signal}, shutting down`);
    const timer = setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    worker
      .stop()
      .then(() => dbClient.close())
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(
    JSON.stringify({ level: 'error', msg: `startup failed: ${migrationErrorLabel(err)}` }),
  );
  process.exit(1);
});
