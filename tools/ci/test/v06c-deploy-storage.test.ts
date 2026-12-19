import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

// Fable review DC-7: the reference stack ran an unpinned, root, unmaintained MinIO image for the
// attachment files. It now keeps them with the filesystem driver on a volume of its own.

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

function envValue(file: string, key: string): string | undefined {
  const line = file.split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
  return line === undefined ? undefined : line.slice(key.length + 1);
}

/** One service of deploy/compose.yaml, from `  <name>:` to the next service. */
function service(compose: string, name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(-1);
  const next = compose.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
  return next === -1 ? compose.slice(start) : compose.slice(start, start + 1 + next);
}

/** The `FROM ... AS name` stage of the Dockerfile, up to the next stage. */
function stage(dockerfile: string, name: string): string {
  const start = dockerfile.search(new RegExp(`^FROM .* AS ${name}$`, 'm'));
  expect(start, name).toBeGreaterThan(-1);
  const next = dockerfile.slice(start + 1).search(/^FROM /m);
  return next === -1 ? dockerfile.slice(start) : dockerfile.slice(start, start + 1 + next);
}

describe('DC-7: the compose stack keeps attachment files on a volume, with no MinIO', () => {
  it('pins every image of the stack by digest, or builds it here', async () => {
    const compose = await text('deploy/compose.yaml');
    const images = [...compose.matchAll(/^\s+image: (\S+)$/gm)].map((m) => m[1] ?? '');
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image, image).toMatch(/@sha256:[0-9a-f]{64}$|^balance-(api|worker|web):/);
    }
    expect(compose).not.toMatch(/minio/i);
    expect(existsSync(resolve(REPO_ROOT, 'config/minio.env.example'))).toBe(false);
  });

  it('gives the api and the worker the filesystem driver on the same path', async () => {
    const api = await text('config/api.env.example');
    const worker = await text('config/worker.env.example');
    for (const env of [api, worker]) {
      expect(envValue(env, 'OBJECT_STORAGE_DRIVER')).toBe('filesystem');
      // The S3 settings stay as comments, for an external store.
      expect(envValue(env, 'OBJECT_STORAGE_SECRET_KEY')).toBeUndefined();
      expect(env).toContain('# OBJECT_STORAGE_ENDPOINT=');
    }
    const path = envValue(api, 'OBJECT_STORAGE_PATH');
    expect(path).toMatch(/^\/[a-z/]+$/);
    expect(envValue(worker, 'OBJECT_STORAGE_PATH')).toBe(path);
  });

  it('mounts one named volume at that path in the api and the worker, on a read-only root', async () => {
    const compose = await text('deploy/compose.yaml');
    const path = envValue(await text('config/api.env.example'), 'OBJECT_STORAGE_PATH') ?? '';
    for (const name of ['api', 'worker']) {
      const block = service(compose, name);
      expect(block, name).toContain(`- files:${path}\n`);
      expect(block, name).toContain('<<: *hardened');
    }
    expect(compose).toMatch(/x-hardened: &hardened\n(?: {2}.*\n)*? {2}read_only: true\n/);
    expect(compose.slice(compose.indexOf('\nvolumes:\n'))).toMatch(/\n {2}files:\n/);
  });

  it('makes that folder in the api and worker images, owned by the user the app runs as', async () => {
    const dockerfile = await text('deploy/Dockerfile');
    const path = envValue(await text('config/api.env.example'), 'OBJECT_STORAGE_PATH') ?? '';
    for (const name of ['api', 'worker']) {
      const body = stage(dockerfile, name);
      const made = body.indexOf(`chown node:node ${path}`);
      expect(made, name).toBeGreaterThan(-1);
      expect(body.indexOf('USER node'), name).toBeGreaterThan(made);
    }
  });

  it('checks an upload and its read back in the deploy smoke test', async () => {
    const script = await text('tools/ci/deploy-smoke.sh');
    for (const step of [
      'attachment upload',
      'attachment read back',
      'the worker sees the attachment file',
    ]) {
      expect(script).toContain(`check '${step}'`);
    }
    expect(script).not.toMatch(/minio/i);
  });
});
