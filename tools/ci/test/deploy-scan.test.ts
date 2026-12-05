import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

/** The lines of one top-level service block of a compose file. */
function service(compose: string, name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(-1);
  const rest = compose.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}\S|\n\S/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

const code = (s: string): string =>
  s
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

describe('scan runtime deploy (review U9)', () => {
  it('puts the runtime on the scan network only, with memory and process limits', async () => {
    const rt = code(service(await text('deploy/compose.scan.yaml'), 'scan-runtime'));
    expect(rt).toMatch(/^ {4}networks: \[scan\]$/m);
    expect(rt).not.toContain('backend');
    expect(rt).toMatch(/^ {4}mem_limit: \S+/m);
    expect(rt).toMatch(/^ {4}pids_limit: \S+/m);
  });

  it('lets only api join the scan network, and no base service joins it', async () => {
    const overlay = await text('deploy/compose.scan.yaml');
    expect(code(service(overlay, 'api'))).toMatch(/^ {4}networks: \[scan\]$/m);
    expect(overlay).toMatch(/^networks:\n(?: {2}#.*\n)* {2}scan:/m);
    expect(code(await text('deploy/compose.yaml'))).not.toMatch(/\bscan\b/);
  });

  it('pins a version tag, never latest, and tells the operator to pin the digest', async () => {
    const overlay = await text('deploy/compose.scan.yaml');
    const image = /image: \$\{SCAN_RUNTIME_IMAGE:-([^}]+)\}/.exec(overlay)?.[1];
    expect(image).toMatch(/^ollama\/ollama:\d+\.\d+\.\d+$/);
    expect(code(overlay)).not.toContain(':latest');
    expect(overlay).toContain('digest');
    expect(overlay).toContain('@sha256:');
    const readme = await text('deploy/README.md');
    expect(readme).toContain('Pin the image digest');
    expect(readme).toContain('@sha256:');
  });
});
