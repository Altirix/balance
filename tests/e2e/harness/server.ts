/**
 * Test servers, run as one child process of the global setup (through tsx, so the TypeScript
 * sources of @balance/api load as they are):
 *  1. the real API app on PGlite (in memory) with the real migrations and test limits;
 *  2. a static server for the built web app that proxies /v1 to the API, with the real
 *     security headers. The browser sees one origin, as in production.
 * Prints one JSON line with the two ports, then runs until it is killed.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createApp, dbSchema, MIGRATIONS_FOLDER, parseLimits, type Database } from '@balance/api';
import { listenFetchApp } from './node-adapter.ts';
import { LIMITS_FILE, SECURITY_HEADERS_FILE, WEB_DIST } from './paths.ts';
import { readCaddyHeaders } from './security-headers.ts';
import { startStaticServer } from './static-server.ts';

async function main(): Promise<void> {
  const client = new PGlite();
  const pg = drizzle(client, { schema: dbSchema });
  await migrate(pg, { migrationsFolder: MIGRATIONS_FOLDER });

  const app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'e2e' },
    limits: parseLimits(readFileSync(LIMITS_FILE, 'utf8')),
    // Both Drizzle drivers extend PgDatabase. The API store code is the same for both.
    db: pg as unknown as Database,
    onUnhandledError: (err) => console.error(`api unhandled error: ${err.name}`),
  });
  const api = await listenFetchApp(app);

  const headers = readCaddyHeaders(SECURITY_HEADERS_FILE);
  const web = await startStaticServer({
    root: WEB_DIST,
    headers: headers.set,
    removeHeaders: headers.removed,
    apiPort: api.port,
  });

  console.log(JSON.stringify({ web: web.port, api: api.port }));
  const stop = () => process.exit(0);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
