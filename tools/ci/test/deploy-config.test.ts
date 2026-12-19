import { existsSync } from 'node:fs';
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

describe('object storage user (M3 security review, S13)', () => {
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
    // To the next service: the migrate block only.
    const block = compose.slice(start, compose.indexOf('\n  db-roles:\n'));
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

describe('Caddy body limits of the scan upload', () => {
  /** A number constant of packages/schema/src/limits.ts, read as text. */
  function constant(limits: string, name: string): number {
    const m = new RegExp(`export const ${name} = ([0-9_]+);`).exec(limits);
    expect(m, name).not.toBeNull();
    return Number((m?.[1] ?? '').replace(/_/g, ''));
  }

  it('lets only the scan upload route take the largest photo set plus the form', async () => {
    const caddy = await text('config/Caddyfile');
    const limits = await text('packages/schema/src/limits.ts');
    const largest =
      constant(limits, 'MAX_SCAN_TOTAL_IMAGE_BYTES') +
      constant(limits, 'SCAN_MULTIPART_OVERHEAD_BYTES');
    const scan = /request_body @scanUpload \{\s*max_size (\d+)MB\s*\}/.exec(caddy);
    const other = /request_body @otherBody \{\s*max_size (\d+)MB\s*\}/.exec(caddy);
    expect(scan).not.toBeNull();
    expect(other).not.toBeNull();
    expect(Number(scan?.[1]) * 1_000_000).toBeGreaterThanOrEqual(largest);
    expect(Number(other?.[1])).toBe(3);
    // The scan matcher is exactly the upload route, and the other matcher is its negation.
    expect(caddy).toContain(
      '@scanUpload {\n\t\t\tmethod POST\n\t\t\tpath_regexp ^/v1/groups/[^/]+/scan$',
    );
    expect(caddy).toContain(
      '@otherBody {\n\t\t\tnot {\n\t\t\t\tmethod POST\n\t\t\t\tpath_regexp ^/v1/groups/[^/]+/scan$',
    );
  });
});

/** The `FROM ... AS name` stage of the Dockerfile, up to the next stage. */
function stage(dockerfile: string, name: string): string {
  const start = dockerfile.search(new RegExp(`^FROM .* AS ${name}$`, 'm'));
  expect(start, name).toBeGreaterThan(-1);
  const next = dockerfile.slice(start + 1).search(/^FROM /m);
  return next === -1 ? dockerfile.slice(start) : dockerfile.slice(start, start + 1 + next);
}

/** Workspace folders (`packages/core`) that a workspace package needs, itself included, transitively. */
async function workspaceDeps(folder: string, seen = new Set<string>()): Promise<Set<string>> {
  if (seen.has(folder)) return seen;
  seen.add(folder);
  const pkg = JSON.parse(await text(`${folder}/package.json`)) as {
    dependencies?: Record<string, string>;
  };
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
    if (!range.startsWith('workspace:')) continue;
    const short = name.replace('@balance/', '');
    const app = `apps/${short}`;
    await workspaceDeps(existsSync(resolve(REPO_ROOT, app)) ? app : `packages/${short}`, seen);
  }
  return seen;
}

// The web image once failed to build because a new workspace package was not copied in.
describe('deploy/Dockerfile copies each workspace package an image needs', () => {
  it.each([
    ['build-web', ['apps/web']],
    ['api', ['apps/api']],
    ['worker', ['apps/worker', 'apps/api']],
  ])('stage %s', async (name, apps) => {
    const dockerfile = await text('deploy/Dockerfile');
    const body = stage(dockerfile, name);
    const needed = new Set<string>();
    for (const app of apps) for (const f of await workspaceDeps(app)) needed.add(f);
    const missing = [...needed].filter((f) => !new RegExp(`^COPY ${f} `, 'm').test(body));
    expect(missing).toEqual([]);
    const manifests = stage(dockerfile, 'manifests');
    const noManifest = [...needed].filter((f) => !manifests.includes(`COPY ${f}/package.json `));
    expect(noManifest).toEqual([]);
  });
});
