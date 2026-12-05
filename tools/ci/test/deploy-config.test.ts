import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

/** Value of `KEY=value` in an env file text, or undefined. Comment lines are ignored. */
function envValue(file: string, key: string): string | undefined {
  const line = file.split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
  return line === undefined ? undefined : line.slice(key.length + 1);
}

describe('object storage user (security review M3-14, S13)', () => {
  it('gives the API and the worker the bucket user, never the MinIO root user', async () => {
    const minio = await text('config/minio.env.example');
    const root = envValue(minio, 'MINIO_ROOT_USER');
    const app = envValue(minio, 'MINIO_APP_USER');
    expect(root).toBeTruthy();
    expect(app).toBeTruthy();
    expect(app).not.toBe(root);
    for (const file of ['config/api.env.example', 'config/worker.env.example']) {
      const env = await text(file);
      expect(envValue(env, 'OBJECT_STORAGE_ACCESS_KEY'), file).toBe(app);
      expect(envValue(env, 'OBJECT_STORAGE_SECRET_KEY'), file).toBe(
        envValue(minio, 'MINIO_APP_PASSWORD'),
      );
      expect(envValue(env, 'OBJECT_STORAGE_SECRET_KEY'), file).not.toBe(
        envValue(minio, 'MINIO_ROOT_PASSWORD'),
      );
    }
  });

  it('keeps the root login out of the api and worker services, and limits the policy to one bucket', async () => {
    const compose = await text('deploy/compose.yaml');
    const service = (name: string): string => {
      const start = compose.indexOf(`\n  ${name}:\n`);
      expect(start, name).toBeGreaterThan(-1);
      const next = compose.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
      return next === -1 ? compose.slice(start) : compose.slice(start, start + 1 + next);
    };
    for (const name of ['api', 'worker']) {
      expect(service(name)).not.toContain('minio.env');
      expect(service(name)).toContain('minio-init');
    }
    const init = service('minio-init');
    expect(init).toContain('minio.env');
    expect(init).toContain('arn:aws:s3:::$$MINIO_BUCKET/*');
    expect(init).not.toMatch(/"Resource": \["\*"\]|arn:aws:s3:::\*/);
    expect(init).not.toContain('s3:*');
  });

  it('gives the migrate service its env file only, no filler values', async () => {
    const compose = await text('deploy/compose.yaml');
    const start = compose.indexOf('\n  migrate:\n');
    const block = compose.slice(start, compose.indexOf('\n  minio-init:\n'));
    expect(block).toContain('env_file: ../config/migrate.env');
    expect(block).not.toMatch(/\n {4}environment:/);
    expect(block).not.toContain('API_PORT');
    expect(block).not.toContain('OBJECT_STORAGE');
    expect(await text('config/migrate.env.example')).not.toMatch(/^(API_PORT|OBJECT_STORAGE)/m);
  });
});

describe('dependabot (F9)', () => {
  it('watches github-actions, npm, and docker', async () => {
    const file = await text('.github/dependabot.yml');
    for (const ecosystem of ['github-actions', 'npm', 'docker']) {
      expect(file).toContain(`package-ecosystem: ${ecosystem}`);
    }
    expect(file).toMatch(/version: 2/);
  });
});
