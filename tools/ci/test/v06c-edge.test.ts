import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

// Fable review, area 6: DC-9 (no Cache-Control on index.html for a client route) and DC-5's
// HTTP/3 finding (Caddy advertised UDP 8443, which the host never published). Both were seen
// with the Caddy of deploy/caddy before the fix: `/new` had no Cache-Control, and every answer
// had `Alt-Svc: h3=":8443"`. The Deploy smoke workflow checks the same on the running stack.

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

/** The last `handle {` block of the site: the app shell and the client routes. */
function shellBlock(caddyfile: string): string {
  const start = caddyfile.lastIndexOf('\n\thandle {\n');
  return caddyfile.slice(start, caddyfile.indexOf('\n\t}\n', start));
}

describe('DC-9: the app shell is checked on every load, whatever path served it', () => {
  it('sets no-cache on every answer of the shell block but the group link page', async () => {
    const block = shellBlock(await text('config/Caddyfile'));
    expect(block).toContain('try_files {path} /index.html');
    expect(block).toContain('@notGroup not path /g /g/*');
    expect(block).toContain('header @notGroup Cache-Control "no-cache"');
    expect(block).toContain('header @group Cache-Control "no-store"');
    // A list of asked-for paths misses every client route that try_files answers.
    expect(block).not.toMatch(/@shell path/);
  });
});

describe('DC-5: Caddy advertises no protocol the host does not publish', () => {
  it('serves HTTP/1.1 and HTTP/2 only, with no UDP port', async () => {
    expect(await text('config/Caddyfile')).toMatch(/servers \{\n\t\tprotocols h1 h2\n\t\}/);
    const compose = await text('deploy/compose.yaml');
    expect(compose).not.toContain('/udp');
    expect(await text('deploy/Dockerfile')).not.toContain('/udp');
  });
});
