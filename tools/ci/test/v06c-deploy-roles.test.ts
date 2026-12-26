import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

// Fable review, area 6: DC-4 (the API and the worker connected as the Postgres superuser) and
// DC-6 (the web image's Caddy pinned only in ARG strings).

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

function envValue(file: string, key: string): string | undefined {
  const line = file.split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
  return line === undefined ? undefined : line.slice(key.length + 1);
}

/** User and password of the DATABASE_URL of an env file. */
async function databaseLogin(path: string): Promise<{ user: string; password: string }> {
  const url = new URL(envValue(await text(path), 'DATABASE_URL') ?? '');
  return { user: url.username, password: url.password };
}

/** One service of deploy/compose.yaml, from `  <name>:` to the next service. */
async function service(name: string): Promise<string> {
  const compose = await text('deploy/compose.yaml');
  const start = compose.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(-1);
  const next = compose.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
  return next === -1 ? compose.slice(start) : compose.slice(start, start + 1 + next);
}

describe('DC-4: the API and the worker connect as a role with rights on rows only', () => {
  it('gives api.env and worker.env the app role, and migrate.env alone the owner', async () => {
    const postgres = await text('config/postgres.env.example');
    const owner = envValue(postgres, 'POSTGRES_USER');
    const app = envValue(postgres, 'APP_DB_USER');
    expect(app).toBeTruthy();
    expect(app).not.toBe(owner);
    for (const file of ['config/api.env.example', 'config/worker.env.example']) {
      expect(await databaseLogin(file), file).toEqual({
        user: app,
        password: envValue(postgres, 'APP_DB_PASSWORD'),
      });
    }
    expect(await databaseLogin('config/migrate.env.example')).toEqual({
      user: owner,
      password: envValue(postgres, 'POSTGRES_PASSWORD'),
    });
  });

  it('makes the role after migrate and before the api and the worker start', async () => {
    const roles = await service('db-roles');
    expect(roles).toMatch(/depends_on:\n\s+migrate:\n\s+condition: service_completed_successfully/);
    expect(roles).toContain('./postgres/app-role.sql:/etc/balance/app-role.sql:ro');
    expect(roles).toContain('read_only: true');
    for (const name of ['api', 'worker']) {
      expect(await service(name), name).toMatch(
        /db-roles:\n\s+condition: service_completed_successfully/,
      );
    }
    expect(await service('preflight')).toContain('APP_DB_PASSWORD');
  });

  it('grants rows only, and no change of an event', async () => {
    const sql = await text('deploy/postgres/app-role.sql');
    expect(sql).toMatch(/NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS/);
    expect(sql).toContain(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_user";',
    );
    expect(sql).toContain('REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.events');
    expect(sql).not.toMatch(
      /GRANT CREATE|GRANT ALL|SUPERUSER(?! )|OWNER TO|pg_read_server_files|pg_execute/,
    );
    // The password comes from the environment, never from the command line.
    expect(sql).toContain('\\getenv app_password APP_DB_PASSWORD');
    expect(await service('db-roles')).not.toMatch(/-v\s+app_password/);
  });
});

describe('DC-6: the Caddy of the web image is a pinned Go module', () => {
  it('builds deploy/caddy/go.mod with go.sum and never resolves versions at build time', async () => {
    const dockerfile = await text('deploy/Dockerfile');
    expect(dockerfile).toContain('COPY deploy/caddy/go.mod deploy/caddy/go.sum ./');
    expect(dockerfile).toContain('go build -mod=readonly');
    expect(dockerfile).not.toMatch(/go get|go mod tidy|go mod init|CADDY_VERSION|CADDY_UPGRADES/);
    expect(await text('deploy/caddy/go.mod')).toMatch(
      /\nrequire github\.com\/caddyserver\/caddy\/v2 v2\.\d+\.\d+\n/,
    );
    const ignore = await text('.dockerignore');
    expect(ignore).toContain('!deploy/caddy/go.mod');
    expect(ignore).toContain('!deploy/caddy/go.sum');
    expect(await text('.github/dependabot.yml')).toMatch(
      /package-ecosystem: gomod\n\s+directory: \/deploy\/caddy\n/,
    );
  });
});
