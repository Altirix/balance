import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Proof for the purity rules of packages/core in eslint.config.js (security review T12). Each
// snippet is linted as a file of packages/core/src with the real config.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const FILE = resolve(ROOT, 'packages/core/src/probe.ts');

const WEB_FILE = resolve(ROOT, 'apps/web/src/probe.ts');

// The probe files do not exist, so the type-aware rules of `src` read them in a default project.
// One ESLint per probe: with one shared instance, each switch between the two probes rebuilt the
// default project (seconds a switch, which timed out the web test under CI load).
function linterFor(probe: string): ESLint {
  return new ESLint({
    cwd: ROOT,
    overrideConfig: {
      files: [probe],
      languageOptions: { parserOptions: { projectService: { allowDefaultProject: [probe] } } },
    },
  });
}
const linters = new Map([
  [FILE, linterFor('packages/core/src/probe.ts')],
  [WEB_FILE, linterFor('apps/web/src/probe.ts')],
]);

async function rulesHit(code: string, filePath = FILE): Promise<string[]> {
  const [result] = await linters.get(filePath)!.lintText(code, { filePath });
  return (result?.messages ?? [])
    .map((m) => m.ruleId)
    .filter((id): id is string => id !== null && id.startsWith('no-restricted'));
}

describe('core purity lint rules', () => {
  // The first lint of each package builds the TypeScript program of its type-aware rules: slow
  // once. Both are built here, so no test pays for one inside its own timeout (apps/web took 18 s
  // in CI and timed out the last test before its retry).
  beforeAll(async () => {
    await rulesHit('', FILE);
    await rulesHit('', WEB_FILE);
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

  it('does not apply the core rules to other packages', async () => {
    expect(
      await rulesHit('export const t = () => setTimeout(() => undefined, 1);', WEB_FILE),
    ).toEqual([]);
  });
});
