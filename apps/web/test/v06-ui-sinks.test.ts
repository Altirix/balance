// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The screens and shared components put group data (names, titles, notes, payment handles) into
 * the page. They do it only through React's escaping: no raw HTML, no script URLs, and a link
 * that opens a new tab never hands it a handle back to this page.
 */

const src = join(import.meta.dirname, '../src');
const DIRS = ['screens', 'components'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = DIRS.flatMap((d) => walk(join(src, d))).map((path) => ({
  name: relative(src, path),
  text: readFileSync(path, 'utf8'),
}));

/** Each match of `pattern` in the UI sources, as "file: match". */
function found(pattern: RegExp): string[] {
  return files.flatMap((f) => [...f.text.matchAll(pattern)].map((m) => `${f.name}: ${m[0]}`));
}

describe('UI output sinks', () => {
  it('reads the screens and components', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('never write raw HTML', () => {
    expect(
      found(/dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML/g),
    ).toEqual([]);
  });

  it('never open a window by script, which would bypass rel="noopener"', () => {
    expect(found(/\bwindow\.open\s*\(/g)).toEqual([]);
  });

  it('give every link to a new tab rel="noopener noreferrer"', () => {
    const links = found(/<a\b[^>]*target="_blank"[^>]*>/g);
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((l) => !l.includes('rel="noopener noreferrer"'))).toEqual([]);
  });

  it('never build a script URL', () => {
    expect(found(/javascript:/gi)).toEqual([]);
  });
});
