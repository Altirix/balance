// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * A part that is drawn on a screen of another chunk must bring its own stylesheet: a class styled
 * only by a stylesheet of another screen renders unstyled until that screen was opened (UI-9).
 * These parts were found by a build of the chunks; each must reach a stylesheet that styles its
 * classes through its own static imports.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

function staticCss(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  if (file.endsWith('.css')) return seen;
  const source = readFileSync(file, 'utf8');
  for (const m of source.matchAll(/^import\s+(?:[^'"]*from\s+)?'(\.[^']+)';/gm)) {
    const base = resolve(dirname(file), m[1] ?? '');
    const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
      (p) => existsSync(p) && statSync(p).isFile() && /\.(css|tsx?)$/.test(p),
    );
    if (found !== undefined) staticCss(found, seen);
  }
  return seen;
}

const styledBy = (file: string, cls: string) =>
  [...staticCss(resolve(SRC, file))]
    .filter((p) => p.endsWith('.css'))
    .some((p) => new RegExp(`\\.${cls}(?![\\w-])`).test(readFileSync(p, 'utf8')));

describe('parts that load their own stylesheet', () => {
  it.each([
    ['screens/presets/PresetNotes.tsx', 'preset-notes'],
    ['screens/presets/SavePresetBox.tsx', 'save-preset'],
    ['screens/members/AccountSection.tsx', 'member-badge'],
    ['screens/members/AccountSection.tsx', 'account-status'],
    ['screens/expenses/PlaceSwipe.tsx', 'item-places'],
    ['screens/categories/CategoryChooser.tsx', 'cat-search'],
  ])('%s styles .%s', (file, cls) => {
    expect(styledBy(file, cls)).toBe(true);
  });
});
