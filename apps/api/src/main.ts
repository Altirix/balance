import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ConfigError, loadConfig, loadLimits } from './config';
import { ssoSetup } from './accounts/sso/setup';
import { applySsoOnly } from './db/account-sso';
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
  // Migrations run under a lock and are idempotent; applying them at start keeps the schema in
  // step with the code. A database that a newer release migrated stops the start.
  logMigrationReport(await runMigrations(dbClient.pool), log, 'applied');
  log('info', `group creation: ${config.groupCreation}`);
  log('info', `demo group: ${config.demoGroup ? 'on' : 'off'}`);
  log('info', `accounts: ${config.passkey === null ? 'off' : `on for ${config.passkey.rpId}`}`);
  // SSO sign-in (D57). The provider is found on the first sign-in, so a provider that is down at
  // start does not stop the API. Sessions follow SSO_ONLY: on, unlinked accounts open the account
  // screen only; off, every session opens everything.
  const sso =
    config.sso === null || config.passkey === null
      ? null
      : ssoSetup(config.sso, config.passkey.origin);
  const changed = await applySsoOnly(dbClient.db, sso?.config.only === true);
  log(
    'info',
    sso === null
      ? 'sso: off'
      : `sso: on (${sso.config.name}${sso.config.only ? ', only way in' : ''}), ${changed} sessions changed`,
  );
  // The object store for attachment files. For S3 this also makes the bucket when it is missing.
  const storage = await createObjectStorage(config.objectStorage);
  log('info', `object storage ready (${config.objectStorage.driver})`);
  // Live update streams (D08): one shared LISTEN connection for this process, not one per stream.
  const streamHub = createStreamHub({
    db: dbClient.db,
    settings: streamSettings(limits.stream),
    listener: createPgHeadListener({
      connectionString: config.databaseUrl,
      onError: (label) => log('warn', `stream listener: ${label}`),
    }),
    onError: (label) => log('warn', `stream check: ${label}`),
  });
  // Receipt scan (D20): on only when the operator chose a provider (SCAN_PROVIDER). The service
  // uses the provider through its interface only. Jobs are in memory of this process. The log gets a
  // reason code and a fixed detail word of a failed job, never a photo, an answer, or a key.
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
    // The public demo group (D36): the route exists only with the switch on. The first visitor
    // makes the group; the worker resets it.
    ...(config.demoGroup ? { demo: { enabled: () => true } } : {}),
    // Log the error name and SQLSTATE only: messages of database errors can hold query parameters.
    onUnhandledError: logUnhandledError(log),
  });
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
      // A slow body cannot hold a request open for long after its headers passed auth (R2).
      // Node applies `requestTimeout` to receiving the request only. A stream (a GET with no
      // body) is received at once, so the timeout does not end it. Streams end by their own
      // `maxLifetimeSeconds`, a failed credential check, the client, or shutdown.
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
    // Open streams would keep the server from closing. End them first; devices reconnect.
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
