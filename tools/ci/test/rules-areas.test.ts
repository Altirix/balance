import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config';
import {
  AREAS_FILE,
  checkAreas,
  globToRegExp,
  parseAreas,
  sourceFiles,
  type Area,
} from '../src/rules/areas';
import { gitAt, parseJson } from '../src/rules/shared';

const area = (name: string, ...globs: string[]): Area => ({
  name,
  owner: `owner of ${name}`,
  globs,
});

describe('globToRegExp', () => {
  it.each([
    ['apps/web/src/screens/**', 'apps/web/src/screens/a/b/C.tsx', true],
    ['apps/web/src/screens/**', 'apps/web/src/screensaver.ts', false],
    ['apps/*/src/**', 'apps/api/src/x.ts', true],
    ['apps/*/src/**', 'apps/api/test/x.ts', false],
    ['apps/web/src/{main.tsx,config.ts}', 'apps/web/src/config.ts', true],
    ['apps/web/src/{main.tsx,config.ts}', 'apps/web/src/configXts', false],
    ['apps/web/src/features/{presets,recurring}.ts', 'apps/web/src/features/recurring.ts', true],
    ['apps/web/src/features/{presets,recurring}.ts', 'apps/web/src/features/recurring/a.ts', false],
    ['a/**/b.ts', 'a/b.ts', true],
    ['a/?.ts', 'a/x.ts', true],
  ])('%s matches %s: %s', (glob, file, expected) => {
    expect(globToRegExp(glob).test(file)).toBe(expected);
  });

  it('refuses a glob with an open brace', () => {
    expect(() => globToRegExp('a/{b,c')).toThrow(/open \{/);
  });
});

describe('checkAreas', () => {
  it('names a file that no area matches', () => {
    const result = checkAreas([area('web', 'apps/web/src/**')], ['apps/api/src/a.ts']);

    expect(result.orphans).toEqual(['apps/api/src/a.ts']);
    expect(result.overlaps).toEqual([]);
  });

  it('names a file that two areas match, with both areas', () => {
    const result = checkAreas(
      [area('screens', 'apps/web/src/screens/**'), area('expenses', 'apps/web/src/*/expenses/**')],
      ['apps/web/src/screens/expenses/A.tsx'],
    );

    expect(result.overlaps).toEqual([
      { file: 'apps/web/src/screens/expenses/A.tsx', areas: ['screens', 'expenses'] },
    ]);
  });

  it('lists a glob that matches no file, and counts each area', () => {
    const result = checkAreas(
      [area('web', 'apps/web/src/**', 'apps/web/src/gone/**')],
      ['apps/web/src/a.ts', 'apps/web/src/b.ts'],
    );

    expect(result.unusedGlobs).toEqual(['web: apps/web/src/gone/**']);
    expect(result.counts.get('web')).toBe(2);
  });
});

describe('parseAreas', () => {
  it('refuses an area without an owner', () => {
    expect(() => parseAreas({ areas: [{ name: 'x', globs: [] }] })).toThrow(
      /area 1 needs a name, an owner and a list of globs/,
    );
  });
});

describe('the area map of this repository (areas.json)', () => {
  const areas = parseAreas(parseJson(readFileSync(resolve(REPO_ROOT, AREAS_FILE), 'utf8')));
  const files = sourceFiles(gitAt(REPO_ROOT));
  const result = checkAreas(areas, files);

  it('covers the source trees', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('gives every source file an area: add a glob in areas.json for each file listed', () => {
    expect(result.orphans).toEqual([]);
  });

  it('gives no source file two areas: narrow the globs in areas.json', () => {
    expect(result.overlaps).toEqual([]);
  });

  it('names each area once', () => {
    const names = areas.map((a) => a.name);
    expect(names).toEqual([...new Set(names)]);
  });
});
