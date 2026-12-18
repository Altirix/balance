import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_API_URL, ENV_BASE_URL, ENV_CONTROL_URL, REPO_ROOT, WEB_DIST } from './paths.ts';
import { clearScores } from '../support/design-shots.ts';
import { startServers } from './start-servers.ts';

/** Builds the web app with vite, unless E2E_SKIP_BUILD=1 and a build exists (CI builds first). */
function buildWeb(): void {
  if (process.env.E2E_SKIP_BUILD === '1' && existsSync(join(WEB_DIST, 'index.html'))) return;
  const result = spawnSync('pnpm', ['--filter', '@balance/web', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    // The build must use the same-origin API default, whatever the shell has set.
    env: { ...process.env, VITE_API_BASE_URL: '', VITE_PUBLIC_ORIGIN: '' },
  });
  if (result.status !== 0) throw new Error('vite build failed');
}

/** Builds the web app, starts the API and the static server, and returns the teardown. */
// eslint-disable-next-line no-restricted-exports -- Playwright loads globalSetup by default export
export default async function globalSetup(): Promise<() => Promise<void>> {
  buildWeb();
  clearScores();
  const { web, api, control, stop } = await startServers();
  process.env[ENV_BASE_URL] = `http://127.0.0.1:${web}`;
  process.env[ENV_API_URL] = `http://127.0.0.1:${api}`;
  process.env[ENV_CONTROL_URL] = `http://127.0.0.1:${control}`;
  return stop;
}
