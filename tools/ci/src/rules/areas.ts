/**
 * Rule 6 of 0.6: one owner per area. Every source file under apps/x/src, packages/x/src and
 * tools/x/src matches exactly one area of areas.json (globs, name, owner). A file with no area or
 * with two fails. An area glob that matches no file is stale bookkeeping: a warning.
 * Run: pnpm areas:check
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRecord, newReport, parseJson, type Git, type Report } from './shared';

export const AREAS_FILE = 'areas.json';

/** The source trees the map must cover. */
const SOURCE_PATHSPECS = [
  ':(glob)apps/*/src/**',
  ':(glob)packages/*/src/**',
  ':(glob)tools/*/src/**',
];

export interface Area {
  name: string;
  owner: string;
  globs: string[];
}

/** Reads areas.json: `{ areas: [{ name, owner, globs }] }`. */
export function parseAreas(json: unknown): Area[] {
  if (!isRecord(json) || !Array.isArray(json.areas))
    throw new Error(`${AREAS_FILE}: no areas list`);
  return json.areas.map((entry: unknown, i): Area => {
    if (
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.owner !== 'string' ||
      !Array.isArray(entry.globs) ||
      !entry.globs.every((g: unknown) => typeof g === 'string')
    ) {
      throw new Error(`${AREAS_FILE}: area ${i + 1} needs a name, an owner and a list of globs`);
    }
    return { name: entry.name, owner: entry.owner, globs: entry.globs.map(String) };
  });
}

function escape(text: string): string {
  return text.replace(/[.+^$()|[\]\\]/g, '\\$&');
}

/**
 * A glob as a regular expression: `**` any folders (or none), `*` any name part, `?` one
 * character, `{a,b}` either. Paths use `/`.
 */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob.charAt(i);
    if (ch === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      const close = glob.indexOf('}', i);
      if (close === -1) throw new Error(`Glob with an open {: ${glob}`);
      const options = glob.slice(i + 1, close).split(',');
      out += `(?:${options.map((o) => globToRegExp(o).source.slice(1, -1)).join('|')})`;
      i = close;
    } else {
      out += escape(ch);
    }
  }
  return new RegExp(`^${out}$`);
}

export interface AreaCheck {
  /** Files that no area matches. */
  orphans: string[];
  /** Files that two or more areas match, with the area names. */
  overlaps: { file: string; areas: string[] }[];
  /** Areas with a glob that matches no file: `area: glob`. */
  unusedGlobs: string[];
  /** Files per area. */
  counts: Map<string, number>;
}

export function checkAreas(areas: Area[], files: string[]): AreaCheck {
  const compiled = areas.map((area) => ({
    area,
    globs: area.globs.map((glob) => ({ glob, re: globToRegExp(glob), used: false })),
  }));
  const orphans: string[] = [];
  const overlaps: { file: string; areas: string[] }[] = [];
  const counts = new Map<string, number>(areas.map((a) => [a.name, 0]));
  for (const file of files) {
    const hits: string[] = [];
    for (const { area, globs } of compiled) {
      let hit = false;
      for (const g of globs) {
        if (g.re.test(file)) {
          g.used = true;
          hit = true;
        }
      }
      if (hit) hits.push(area.name);
    }
    if (hits.length === 0) orphans.push(file);
    if (hits.length > 1) overlaps.push({ file, areas: hits });
    if (hits.length === 1 && hits[0] !== undefined) {
      counts.set(hits[0], (counts.get(hits[0]) ?? 0) + 1);
    }
  }
  const unusedGlobs = compiled.flatMap(({ area, globs }) =>
    globs.filter((g) => !g.used).map((g) => `${area.name}: ${g.glob}`),
  );
  return { orphans, overlaps, unusedGlobs, counts };
}

/** Source files in the working tree: tracked and new (not ignored), that still exist. */
export function sourceFiles(git: Git): string[] {
  const out =
    git.run([
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...SOURCE_PATHSPECS,
    ]) ?? '';
  return [...new Set(out.split('\n'))]
    .filter((file) => file !== '' && existsSync(resolve(git.root, file)))
    .sort();
}

export function areasCheck(git: Git): Report {
  const report = newReport('Area map (rule 6)');
  const areas = parseAreas(parseJson(readFileSync(resolve(git.root, AREAS_FILE), 'utf8')));
  const files = sourceFiles(git);
  const result = checkAreas(areas, files);
  report.lines.push(`${files.length} source files in ${areas.length} areas.`);
  for (const area of areas) {
    report.lines.push(`  ${area.name} (${area.owner}): ${result.counts.get(area.name) ?? 0}`);
  }
  if (result.orphans.length > 0) {
    report.errors.push(
      `${result.orphans.length} source files have no area:` +
        `${result.orphans.map((f) => `\n    ${f}`).join('')}\n` +
        `  Add a glob for each to the area that owns it in ${AREAS_FILE} (or a new area with its owner).`,
    );
  }
  if (result.overlaps.length > 0) {
    report.errors.push(
      `${result.overlaps.length} source files have more than one area:` +
        `${result.overlaps.map((o) => `\n    ${o.file}: ${o.areas.join(', ')}`).join('')}\n` +
        `  Narrow the globs in ${AREAS_FILE} so one area owns each file.`,
    );
  }
  for (const glob of result.unusedGlobs) {
    report.warnings.push(`${AREAS_FILE}: the glob ${glob} matches no file. Remove it.`);
  }
  return report;
}
