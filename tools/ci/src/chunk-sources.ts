/*
 * Chunk sources: which source files fill a built chunk, by minified bytes, read from its
 * sourcemap. CI prints the start chunk's top sources when the bundle size check fails.
 * Usage: tsx src/chunk-sources.ts --dir <built assets with .map files> [--chunk index] [--top 10]
 */
import { readFile, readdir } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { decode } from '@jridgewell/sourcemap-codec';
import { REPO_ROOT, runIfMain } from './config.js';

interface SourceMap {
  sources: string[];
  mappings: string;
}

/** A package name for files under node_modules, else the path as given. */
export function sourceName(path: string): string {
  const pkg = /node_modules\/(?:\.pnpm\/.*\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(path);
  if (pkg) return `npm:${pkg[1]}`;
  return path;
}

/** Minified bytes per source name, largest first. Bytes no mapping covers count as `(unmapped)`. */
export function chunkSources(code: string, map: SourceMap): [string, number][] {
  const bytes = new Map<string, number>();
  const lines = code.split('\n');
  decode(map.mappings).forEach((segments, index) => {
    const line = lines[index] ?? '';
    segments.forEach((segment, i) => {
      const end = segments[i + 1]?.[0] ?? line.length;
      const source = segment[1] === undefined ? undefined : map.sources[segment[1]];
      const name = source === undefined ? '(unmapped)' : sourceName(source);
      bytes.set(name, (bytes.get(name) ?? 0) + end - segment[0]);
    });
  });
  return [...bytes].sort((a, b) => b[1] - a[1]);
}

runIfMain(import.meta.url, async () => {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      chunk: { type: 'string', default: 'index' },
      top: { type: 'string', default: '10' },
    },
  });
  if (values.dir === undefined) throw new Error('Usage: chunk-sources --dir <built assets>');
  const name = (await readdir(values.dir)).find(
    (file) => file.startsWith(`${values.chunk}-`) && file.endsWith('.js'),
  );
  if (name === undefined) throw new Error(`No ${values.chunk}-*.js in ${values.dir}`);
  const file = resolve(values.dir, name);
  const code = await readFile(file, 'utf8');
  const map = JSON.parse(await readFile(`${file}.map`, 'utf8')) as SourceMap;
  map.sources = map.sources.map((source) => relative(REPO_ROOT, resolve(dirname(file), source)));
  console.log(`Top sources of ${name} (minified bytes, before compression):`);
  for (const [source, bytes] of chunkSources(code, map).slice(0, Number(values.top))) {
    console.log(`${(bytes / 1000).toFixed(1).padStart(8)} kB  ${source}`);
  }
});
