import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  E2E_ROOT,
  ENV_API_URL,
  ENV_BASE_URL,
  ENV_CONTROL_URL,
  REPO_ROOT,
  WEB_DIST,
} from './paths.ts';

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

function startServers(): Promise<{
  child: ChildProcess;
  web: number;
  api: number;
  control: number;
}> {
  const child = spawn('pnpm', ['exec', 'tsx', 'harness/server.ts'], {
    cwd: E2E_ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((ok, fail) => {
    let buffer = '';
    const timer = setTimeout(() => fail(new Error('test servers did not start in 60 s')), 60_000);
    child.once('exit', (code) => fail(new Error(`test servers exited with code ${code}`)));
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const line = buffer.split('\n').find((l) => l.startsWith('{'));
      if (line === undefined) return;
      clearTimeout(timer);
      const ports = JSON.parse(line) as { web: number; api: number; control: number };
      ok({ child, ...ports });
    });
  });
}

/** Builds the web app, starts the API and the static server, and returns the teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  buildWeb();
  const { child, web, api, control } = await startServers();
  process.env[ENV_BASE_URL] = `http://127.0.0.1:${web}`;
  process.env[ENV_API_URL] = `http://127.0.0.1:${api}`;
  process.env[ENV_CONTROL_URL] = `http://127.0.0.1:${control}`;
  return () =>
    new Promise<void>((ok) => {
      child.once('exit', () => ok());
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
    });
}
