import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Proof for the purity rules of packages/core and packages/receipt-reader in eslint.config.js
// (security review T12). Each snippet is linted as a file of the package with the real config.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const FILE = resolve(ROOT, 'packages/core/src/probe.ts');

const WEB_FILE = resolve(ROOT, 'apps/web/src/probe.ts');
const READER_FILE = resolve(ROOT, 'packages/receipt-reader/src/probe.ts');

// The probe files do not exist, so the type-aware rules of `src` read them in a default project.
// typescript-eslint keeps one project service per process, so one ESLint lists every probe: a
// second instance with its own list was ignored, and its probes failed to parse (no rule ran).
const PROBES = [FILE, WEB_FILE, READER_FILE];
const linter = new ESLint({
  cwd: ROOT,
  overrideConfig: {
    files: PROBES.map((probe) => relative(ROOT, probe)),
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: PROBES.map((probe) => relative(ROOT, probe)) },
      },
    },
  },
});

async function rulesHit(code: string, filePath = FILE): Promise<string[]> {
  const [result] = await linter.lintText(code, { filePath });
  const messages = result?.messages ?? [];
  // A parse error has no rule: it would pass every "allows" test without linting anything.
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages
    .map((m) => m.ruleId)
    .filter((id): id is string => id !== null && id.startsWith('no-restricted'));
}

describe('core purity lint rules', () => {
  // The first lint of each package builds the TypeScript program of its type-aware rules: slow
  // once. All are built here, so no test pays for one inside its own timeout (apps/web took 18 s
  // in CI and timed out the last test before its retry).
  beforeAll(async () => {
    await rulesHit('', FILE);
    await rulesHit('', WEB_FILE);
    await rulesHit('', READER_FILE);
  }, 120_000);

  const refused: [string, string][] = [
    ['dynamic import', "export const load = () => import('node:fs');"],
    ['globalThis.fetch', 'export const f = () => globalThis.fetch;'],
    ['globalThis.crypto', 'export const c = () => globalThis.crypto;'],
    ['self', 'export const s = () => self;'],
    ['global', 'export const g = () => global;'],
    ['computed Date member', "export const n = () => Date['now']();"],
    ['computed Math member', "export const r = () => Math['random']();"],
    ['setTimeout', 'export const t = () => setTimeout(() => undefined, 1);'],
    ['setInterval', 'export const t = () => setInterval(() => undefined, 1);'],
    ['setImmediate', 'export const t = () => setImmediate(() => undefined);'],
    ['clearTimeout', 'export const t = () => clearTimeout(undefined);'],
    ['queueMicrotask', 'export const t = () => queueMicrotask(() => undefined);'],
    ['Date.now (still refused)', 'export const n = () => Date.now();'],
    ['fetch (still refused)', "export const f = () => fetch('/');"],
  ];

  it.each(refused)('refuses %s in packages/core', async (_name, code) => {
    expect((await rulesHit(code)).length).toBeGreaterThan(0);
  });

  it('allows pure code: new Date(value), Math.max, a dotted Date member', async () => {
    const code = 'export const d = (v: number) => new Date(v).getTime() + Math.max(1, 2);';
    expect(await rulesHit(code)).toEqual([]);
  });

  it('refuses the receipt reader in packages/core', async () => {
    expect(await rulesHit("export * from '@balance/receipt-reader';")).not.toEqual([]);
  });

  it.each(refused)('refuses %s in packages/receipt-reader', async (_name, code) => {
    expect((await rulesHit(code, READER_FILE)).length).toBeGreaterThan(0);
  });

  it('lets packages/receipt-reader import core', async () => {
    expect(await rulesHit("export * from '@balance/core';", READER_FILE)).toEqual([]);
  });

  it('does not apply the core rules to other packages', async () => {
    expect(
      await rulesHit('export const t = () => setTimeout(() => undefined, 1);', WEB_FILE),
    ).toEqual([]);
  });
});
