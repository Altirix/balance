/*
 * Dev CI (`pnpm ci:dev`): the under-a-minute tier, on every push to a work branch and locally.
 * It looks only at what the branch changed since main: format and lint of the changed files,
 * typecheck of every package from a cached build state, and the unit tests that name or import a
 * changed file. Pull request CI still runs everything (docs/guide/developer-guide.md, section 10).
 * Usage: tsx src/dev-check.ts [<base ref>]   (default: the merge base with origin/main)
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { REPO_ROOT, runIfMain } from './config';

/** Most test files the dev tier runs; the rest wait for pull request CI. */
const MAX_TESTS = 25;
/** The dev tier's aim in seconds: past it the run warns, it does not fail. */
const TARGET_SECONDS = 60;
/** Build state of the incremental typecheck, kept between runs (CI caches this folder). */
const CACHE_DIR = 'node_modules/.cache/balance-dev';

const CODE = /\.(ts|tsx|js|mjs|cjs|jsx)$/;
const TEST = /\.test\.(ts|tsx)$/;
const WORKSPACE_GLOBS = ['apps', 'packages', 'tools', 'tests'];
/** Names too common to pick tests by: every folder has one. */
const COMMON_NAMES = new Set(['index', 'types', 'main', 'config', 'utils', 'helpers', 'support']);

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const lines = (text: string) => text.split('\n').filter((l) => l !== '');

/** Files changed since `base`: committed, staged, unstaged and new, that still exist. */
function changedFiles(base: string): string[] {
  const all = new Set([
    ...lines(git('diff', '--name-only', '--diff-filter=ACMR', base)),
    ...lines(git('ls-files', '--others', '--exclude-standard')),
  ]);
  return [...all].filter((f) => existsSync(path.join(REPO_ROOT, f))).sort();
}

/** The path, without extension, that a relative import of `from` names. */
function importTarget(from: string, specifier: string): string {
  return path.posix.join(path.posix.dirname(from), specifier).replace(CODE, '');
}

/**
 * Test files for the changed files: the changed tests first, then tests that import a changed file
 * by a relative path (a barrel `index` does not count, it would pick nearly every test), then tests
 * whose path holds a changed file's name. At most `max`.
 */
export function pickTests(
  changed: string[],
  tests: { file: string; text: string }[],
  max = MAX_TESTS,
): { picked: string[]; left: number } {
  const changedTests = changed.filter((f) => TEST.test(f));
  const sources = changed.filter((f) => CODE.test(f) && !TEST.test(f));
  const stems = new Set(
    sources
      .filter((f) => path.posix.basename(f).replace(CODE, '') !== 'index')
      .map((f) => f.replace(CODE, '')),
  );
  const names = new Set(
    sources
      .map((f) => path.posix.basename(f).replace(CODE, ''))
      .filter((n) => n.length >= 4 && !COMMON_NAMES.has(n)),
  );
  const importers = tests
    .filter(({ file, text }) =>
      [...text.matchAll(/from '(\.{1,2}\/[^']+)'/g)].some((m) =>
        stems.has(importTarget(file, m[1]!)),
      ),
    )
    .map((t) => t.file);
  const named = tests
    .filter(({ file }) => [...names].some((n) => file.split(/[/.]/).includes(n)))
    .map((t) => t.file);
  const all = [...new Set([...changedTests, ...importers, ...named])];
  return { picked: all.slice(0, max), left: Math.max(0, all.length - max) };
}

/** Every vitest file of the workspace (not tests/e2e, which is Playwright), with its text. */
function allTests(): { file: string; text: string }[] {
  return lines(git('ls-files', '*.test.ts', '*.test.tsx'))
    .filter((f) => !f.startsWith('tests/e2e/'))
    .map((file) => ({ file, text: readFileSync(path.join(REPO_ROOT, file), 'utf8') }));
}

/** Workspace folders that have a `typecheck` script. */
function typecheckDirs(): string[] {
  return WORKSPACE_GLOBS.flatMap((top) =>
    readdirSync(path.join(REPO_ROOT, top), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => `${top}/${d.name}`)
      .filter((dir) => {
        const manifest = path.join(REPO_ROOT, dir, 'package.json');
        return existsSync(manifest) && readFileSync(manifest, 'utf8').includes('"typecheck"');
      }),
  );
}

type Check = { name: string; command: string; args: string[] };

/** Runs the checks side by side; prints each one's output as one block once all have ended. */
async function runAll(checks: Check[]): Promise<string[]> {
  const ci = process.env.GITHUB_ACTIONS === 'true';
  const results = await Promise.all(
    checks.map(
      (check) =>
        new Promise<{ check: Check; ok: boolean; out: string; seconds: number }>((done) => {
          const start = Date.now();
          let out = '';
          const child = spawn(check.command, check.args, { cwd: REPO_ROOT, shell: false });
          child.stdout.on('data', (d: Buffer) => (out += d.toString()));
          child.stderr.on('data', (d: Buffer) => (out += d.toString()));
          child.on('close', (code) =>
            done({ check, ok: code === 0, out, seconds: (Date.now() - start) / 1000 }),
          );
        }),
    ),
  );
  for (const { check, ok, out, seconds } of results) {
    const title = `${check.name} (${ok ? 'ok' : 'FAILED'}, ${seconds.toFixed(1)} s)`;
    console.log(ci ? `::group::${title}` : `\n== ${title}`);
    process.stdout.write(out);
    if (ci) console.log('::endgroup::');
  }
  return results.filter((r) => !r.ok).map((r) => r.check.name);
}

function defaultBase(): string {
  try {
    return git('merge-base', 'HEAD', 'origin/main').trim();
  } catch {
    return 'HEAD';
  }
}

async function main(): Promise<void> {
  const start = Date.now();
  const base = process.argv[2] ?? defaultBase();
  const changed = changedFiles(base);
  const { picked, left } = pickTests(changed, allTests());
  console.log(
    `Dev CI: ${changed.length} files changed since ${base.slice(0, 12)}; ${picked.length} test files` +
      (left > 0 ? ` (${left} more left for pull request CI)` : ''),
  );

  const require = createRequire(path.join(REPO_ROOT, 'package.json'));
  const node = process.execPath;
  const bin = (pkg: string, file: string) =>
    path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file);
  mkdirSync(path.join(REPO_ROOT, CACHE_DIR), { recursive: true });

  const checks: Check[] = typecheckDirs().map((dir) => ({
    name: `Typecheck ${dir}`,
    command: node,
    args: [
      bin('typescript', 'bin/tsc'),
      ...['--noEmit', '-p', `${dir}/tsconfig.json`, '--incremental'],
      ...['--tsBuildInfoFile', `${CACHE_DIR}/${dir.replace('/', '-')}.tsbuildinfo`],
    ],
  }));
  if (changed.length > 0) {
    checks.push({
      name: 'Format (changed files)',
      command: node,
      args: [bin('prettier', 'bin/prettier.cjs'), '--check', '--ignore-unknown', ...changed],
    });
  }
  const code = changed.filter((f) => CODE.test(f));
  if (code.length > 0) {
    checks.push({
      name: 'Lint (changed files)',
      command: node,
      args: [bin('eslint', 'bin/eslint.js'), '--no-warn-ignored', ...code],
    });
  }
  if (picked.length > 0) {
    checks.push({
      name: 'Unit tests (changed and related files)',
      command: node,
      args: [bin('vitest', 'vitest.mjs'), 'run', '--reporter=dot', '--passWithNoTests', ...picked],
    });
  }

  const failed = await runAll(checks);
  const seconds = (Date.now() - start) / 1000;
  console.log(`\nDev CI took ${seconds.toFixed(0)} s (aim: under ${TARGET_SECONDS} s).`);
  if (seconds > TARGET_SECONDS) {
    console.log(
      `::warning title=Dev CI over its aim::took ${seconds.toFixed(0)} s, aim ${TARGET_SECONDS} s`,
    );
  }
  for (const name of failed)
    console.log(`::error title=${name}::${name} failed (see its block above)`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}

runIfMain(import.meta.url, main);
