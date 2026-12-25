import { addDays, utcDate } from '@balance/core';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ConfigError, loadConfig, loadLimits } from './config';
import { ssoSetup } from './accounts/sso/setup';
import { applySsoOnly } from './db/accounts';
import { createDbClient } from './db/client';
import { makeLog } from './log';
import { logMigrationReport, migrationErrorLabel, runMigrations } from './db/migrate';
import { scanLimitIssues, scanProviderOf } from './scan/config';
import { createScanService } from './scan/service';
import { logUnhandledError, safeErrorLabel } from './security/safe-error';
import { createPgHeadListener } from './sync/head-listener';
import { createStreamHub, streamSettings } from './sync/stream-hub';
import { createObjectStorage } from './storage/config';

async function main(): Promise<void> {
  let config;
  let limits;
  try {
    config = loadConfig();
    limits = loadLimits(config.limitsFile);
    const scanIssues =
      config.scan === null ? [] : scanLimitIssues(config.scan.provider, limits.scan);
    if (scanIssues.length > 0) throw new ConfigError(scanIssues);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const log = makeLog(config.logLevel);
  const dbClient = createDbClient(config);
  // A database that a newer release migrated stops the start.
  logMigrationReport(await runMigrations(dbClient.pool), log, 'applied');
  log('info', `group creation: ${config.groupCreation}`);
  log('info', `demo group: ${config.demoGroup ? 'on' : 'off'}`);
  log('info', `push notifications: ${config.push ? 'on' : 'off'}`);
  log('info', `accounts: ${config.passkey === null ? 'off' : `on for ${config.passkey.rpId}`}`);
  // Discovery waits for the first sign-in, so a provider down at start does not stop the API.
  const sso =
    config.sso === null || config.passkey === null
      ? null
      : ssoSetup(config.sso, config.passkey.origin);
  const changed = await applySsoOnly(
    dbClient.db,
    sso?.config.only === true ? addDays(utcDate(new Date()), sso.config.sessionDays) : null,
  );
  log(
    'info',
    sso === null
      ? 'sso: off'
      : `sso: on (${sso.config.name}${sso.config.only ? ', only way in' : ''}), ${changed} sessions changed`,
  );
  const storage = await createObjectStorage(config.objectStorage);
  log('info', `object storage ready (${config.objectStorage.driver})`);
  const streamHub = createStreamHub({
    db: dbClient.db,
    settings: streamSettings(limits.stream),
    listener: createPgHeadListener({
      connectionString: config.databaseUrl,
      onError: (label) => log('warn', `stream listener: ${label}`),
    }),
    onError: (label) => log('warn', `stream check: ${label}`),
  });
  // Logs a failed job's reason code only, never a photo, an answer, or a key.
  const scanConfig = config.scan;
  const scan =
    scanConfig === null
      ? undefined
      : createScanService({
          reader: scanProviderOf(scanConfig).open(scanConfig),
          provider: scanConfig.provider,
          sentTo: scanConfig.sentTo,
          settings: scanConfig,
          limits: limits.scan,
          maxTrackedKeys: limits.rate.maxTrackedKeys,
          onFailure: (reason, detail) =>
            log('warn', `scan job failed: ${reason}${detail === null ? '' : ` (${detail})`}`),
        });
  log(
    'info',
    scanConfig === null
      ? 'receipt scan is off'
      : `receipt scan is on (${scanConfig.provider}, model ${scanConfig.model})`,
  );
  const app = createApp({
    config,
    limits,
    db: dbClient.db,
    streamHub,
    storage,
    scan,
    passkey: config.passkey,
    sso,
    push: config.push,
    ...(config.demoGroup ? { demo: { enabled: () => true } } : {}),
    onUnhandledError: logUnhandledError(log),
  });
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
      // `requestTimeout` covers receiving only (R2); streams end by their own lifetime.
      serverOptions: {
        requestTimeout: config.requestTimeoutMs,
        headersTimeout: config.headersTimeoutMs,
      },
    },
    (info) => {
      log('info', `listening on port ${info.port}`);
    },
  );

  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    log('info', `received ${signal}, shutting down`);
    const timer = setTimeout(() => process.exit(1), 10_000);
    timer.unref();
    streamHub
      .close()
      .catch((err: unknown) => log('error', `stream close failed: ${safeErrorLabel(err)}`));
    scan?.close();
    server.close((err) => {
      dbClient.close().then(
        () => process.exit(err ? 1 : 0),
        () => process.exit(1),
      );
    });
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
