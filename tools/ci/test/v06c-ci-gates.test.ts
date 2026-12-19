import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config.js';

// The gates of main and of a release (Fable review, area 6): DC-1 runners, DC-2 tag releases,
// DC-3 required checks, DC-8 Postgres majors.

const WORKFLOWS = resolve(REPO_ROOT, '.github/workflows');

async function text(path: string): Promise<string> {
  return readFile(resolve(REPO_ROOT, path), 'utf8');
}

/** The text of one job of a workflow: from `  <id>:` to the next job or the end. */
function job(workflow: string, id: string): string {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n'));
  const start = jobs.indexOf(`\n  ${id}:\n`);
  expect(start, `job ${id}`).toBeGreaterThan(-1);
  const rest = jobs.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** The ids of the jobs of a workflow. */
function jobIds(workflow: string): string[] {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n'));
  return [...jobs.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)].map((m) => m[1]!);
}

/** The `on:` block of a workflow. */
function triggers(workflow: string): string {
  const start = workflow.indexOf('\non:\n');
  const end = workflow.slice(start + 1).search(/\n[a-z]/);
  return workflow.slice(start, start + 1 + end);
}

describe('DC-1: no job runs on a self-hosted runner', () => {
  it('runs every job of every workflow on a GitHub-hosted runner', async () => {
    for (const file of readdirSync(WORKFLOWS)) {
      const workflow = await text(`.github/workflows/${file}`);
      for (const line of workflow.split('\n').filter((l) => /^\s+runs-on:/.test(l))) {
        expect(line, file).toMatch(/runs-on: ubuntu-[a-z0-9.]+$/);
      }
    }
  });
});

describe('DC-2: a pushed tag releases a commit of main only', () => {
  it('stops a tag run whose commit is not on main, before any check or publish', async () => {
    const release = await text('.github/workflows/release.yml');
    const version = job(release, 'version');
    expect(version).toContain('fetch-depth: 0');
    const tagBranch = version.slice(version.indexOf('if [ "$REF_TYPE" = tag ]'));
    expect(tagBranch.slice(0, tagBranch.indexOf('elif'))).toMatch(
      /git merge-base --is-ancestor "\$SHA" origin\/main/,
    );
    expect(job(release, 'release')).toMatch(/needs: \[version, ci, database, /);
  });
});

describe('DC-3: the checks that main requires', () => {
  it('has one CI result job that needs every check job of ci.yml and fails on any failure', async () => {
    const ci = await text('.github/workflows/ci.yml');
    const result = job(ci, 'ci-ok');
    expect(result).toContain('name: CI result');
    expect(result).toContain('if: ${{ always() }}');
    const needs = /needs: \[([^\]]+)\]/.exec(result)?.[1]?.split(/,\s*/) ?? [];
    // Every job but the result itself and the two that only report on the others.
    const checks = jobIds(ci).filter(
      (id) => !['ci-ok', 'design-compare', 'red-vs-main'].includes(id),
    );
    expect(needs.sort()).toEqual(checks.sort());
    expect(result).toMatch(/\.result != "success" and \.result != "skipped"/);
  });

  it('starts the required checks of other workflows on every pull request', async () => {
    // A `paths:` filter leaves a required check unstarted, which blocks the merge for good.
    for (const file of ['database.yml', 'mutation-changed.yml', 'codeql.yml', 'ci.yml']) {
      const on = triggers(await text(`.github/workflows/${file}`));
      expect(on, file).toMatch(/\n {2}pull_request:\n/);
      expect(on, file).not.toContain('paths');
    }
  });

  it('skips the database job by its own check, which counts as passed', async () => {
    const database = await text('.github/workflows/database.yml');
    expect(job(database, 'postgres')).toContain("if: ${{ needs.changes.outputs.run == 'true' }}");
    expect(job(database, 'changes')).toContain('git diff --quiet HEAD^1 --');
  });

  it('names the required checks in the ruleset file of claude/reviews/required-checks.md as the workflows name them', async () => {
    const doc = await text('claude/reviews/required-checks.md');
    const rules = await text('claude/reviews/rulesets/main-required-checks.json');
    const ci = await text('.github/workflows/ci.yml');
    expect(job(ci, 'ci-ok')).toContain('name: CI result');
    expect(doc).toContain('--input claude/reviews/rulesets/main-required-checks.json');
    for (const context of ['CI result', 'postgres', 'mutation-changed', 'analyze']) {
      expect(rules).toContain(`{ "context": "${context}", "integration_id": 15368 }`);
    }
    expect(rules).toContain('"strict_required_status_checks_policy": false');
    expect(jobIds(await text('.github/workflows/database.yml'))).toContain('postgres');
    expect(jobIds(await text('.github/workflows/mutation-changed.yml'))).toContain(
      'mutation-changed',
    );
    expect(jobIds(await text('.github/workflows/codeql.yml'))).toContain('analyze');
  });
});

describe('DC-5: the compose stack is started nightly and in each release, never on a pull request', () => {
  it('runs deploy-smoke on schedule, by hand and from the release, and the release waits for it', async () => {
    const smoke = await text('.github/workflows/deploy-smoke.yml');
    const on = triggers(smoke);
    expect(on).toContain('schedule:');
    expect(on).toContain('workflow_call:');
    expect(on).not.toContain('pull_request');
    expect(job(smoke, 'deploy-smoke')).toContain('run: tools/ci/deploy-smoke.sh');
    const release = await text('.github/workflows/release.yml');
    expect(job(release, 'deploy-smoke')).toContain('uses: ./.github/workflows/deploy-smoke.yml');
    expect(/needs: \[([^\]]+)\]/.exec(job(release, 'release'))?.[1]).toContain('deploy-smoke');
  });

  it('checks health, the edge headers, the body limit and the database role of the running stack', async () => {
    const script = await text('tools/ci/deploy-smoke.sh');
    for (const step of [
      'preflight refuses the placeholder passwords',
      'caddy validate',
      '/v1/healthz through Caddy',
      'CSP header on /',
      'Cache-Control no-cache on a client route',
      'no Alt-Svc header',
      'a body over 3 MB is refused',
      'api and worker connect as balance_app only',
      'balance_app is no superuser',
    ]) {
      expect(script).toContain(`check '${step}'`);
    }
  });
});

describe('DC-8: a Postgres major is never a Dependabot merge', () => {
  it('ignores major updates of the postgres image in deploy/compose.yaml', async () => {
    const dependabot = await text('.github/dependabot.yml');
    const entry = dependabot.slice(
      dependabot.indexOf('package-ecosystem: docker-compose\n    directory: /deploy\n'),
    );
    expect(entry.slice(0, entry.indexOf('\n\n'))).toMatch(
      /ignore:\n\s+- dependency-name: postgres\n\s+update-types: \['version-update:semver-major'\]/,
    );
  });
});
