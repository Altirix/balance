import { spawn, type ChildProcess } from 'node:child_process';
import { E2E_ROOT } from './paths.ts';

/** The ports of one harness process (harness/server.ts): web app, API and control server. */
export interface Servers {
  web: number;
  api: number;
  control: number;
}

/**
 * Starts one harness process: its own PGlite database, API, static server and control server,
 * on random ports. The global setup starts the one that every spec shares; the scan specs start
 * one each per worker (support/fixtures.ts), since the fake scan runtime is one state a process.
 * The returned function stops it.
 */
export function startServers(): Promise<Servers & { stop: () => Promise<void> }> {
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
      const ports = JSON.parse(line) as Servers;
      ok({ ...ports, stop: () => stop(child) });
    });
  });
}

function stop(child: ChildProcess): Promise<void> {
  return new Promise<void>((ok) => {
    if (child.exitCode !== null) return ok();
    child.once('exit', () => ok());
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
  });
}
