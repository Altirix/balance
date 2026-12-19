/** A throwaway git repository for the 0.6 rule checks: write files, commit, compare. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitAt, type Git } from '../../src/rules/shared';

export interface TestRepo {
  git: Git;
  write(files: Record<string, string>): void;
  /** Commits everything and returns the commit's SHA. */
  commit(message: string): string;
  remove(): void;
}

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};

export function makeRepo(): TestRepo {
  const root = mkdtempSync(join(tmpdir(), 'rules-repo-'));
  const run = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, env: GIT_ENV, encoding: 'utf8' }).trim();
  run('init', '-q', '-b', 'main');
  run('config', 'commit.gpgsign', 'false');
  return {
    git: gitAt(root),
    write(files) {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
      }
    },
    commit(message) {
      run('add', '-A');
      run('commit', '-q', '--allow-empty', '-m', message);
      return run('rev-parse', 'HEAD');
    },
    remove() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** eslint-suppressions.json text with the given counts: `{ file: { rule: count } }`. */
export function suppressions(entries: Record<string, Record<string, number>>): string {
  const json = Object.fromEntries(
    Object.entries(entries).map(([file, rules]) => [
      file,
      Object.fromEntries(Object.entries(rules).map(([rule, count]) => [rule, { count }])),
    ]),
  );
  return JSON.stringify(json);
}
