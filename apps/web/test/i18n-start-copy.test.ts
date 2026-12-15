import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lazyCopy } from '../src/i18n/en.lazy';

/*
 * The copy in i18n/en.lazy.ts loads with the first screen that loads on first use. A module of
 * the start page that reads it would find it missing. This walks the modules the start page can
 * run: every static import from main.tsx, and every dynamic import except the screens of the
 * route table (those wait for the copy, app/lazy.tsx) and parts loaded after `loadLazyCopy()`.
 * None of them may read a lazy namespace.
 */

const SRC = resolve(__dirname, '../src');
const ROUTES = resolve(SRC, 'app/routes.tsx');

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}

/** The value imports of a module (type-only imports carry no code). */
function importsOf(file: string, source: string): string[] {
  const statics = [
    ...source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gms),
  ].map((m) => m[1]);
  // A part that waits for the copy first (`loadLazyCopy().then(() => import(…))`) may read it.
  const dynamics =
    file === ROUTES
      ? []
      : [...source.matchAll(/(loadLazyCopy\(\)\s*\.then\(\(\) => )?import\(\s*['"]([^'"]+)['"]/g)]
          .filter((m) => m[1] === undefined)
          .map((m) => m[2]);
  return [...statics, ...dynamics]
    .map((spec) => resolveImport(file, spec ?? ''))
    .filter((f): f is string => f !== null && /\.tsx?$/.test(f));
}

function startModules(): Map<string, string> {
  const seen = new Map<string, string>();
  const todo = [resolve(SRC, 'main.tsx')];
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (seen.has(file)) continue;
    const source = readFileSync(file, 'utf8');
    seen.set(file, source);
    todo.push(...importsOf(file, source));
  }
  return seen;
}

describe('copy of the start page', () => {
  it('reads no namespace that loads with the lazy screens', () => {
    const lazy = Object.keys(lazyCopy).join('|');
    const reads = new RegExp(`\\b(?:t|en)\\.(?:${lazy})\\b`);
    const modules = startModules();
    const offenders = [...modules]
      .filter(([file, source]) => !file.includes('/i18n/') && reads.test(source))
      .map(([file]) => relative(SRC, file));
    expect(modules.size).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
