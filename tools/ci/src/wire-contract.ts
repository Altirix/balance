/*
 * What a device on the last release can read.
 *
 * The app refuses a page of changes that holds anything its own schemas do not know: a new event
 * type, a new field, or a new choice such as `daily`. So one such change in a group stops every
 * device on an older version from syncing that group until it updates. That may be right, but the
 * release notes must say so. `packages/schema/released.txt` lists what the last release reads;
 * tools/ci/test/wire-contract.test.ts compares the schemas with it.
 *
 * Usage: pnpm contract:released v0.8.0   (after a release: writes the list from its tag)
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, runIfMain } from './config';

export const RELEASED_FILE = 'packages/schema/released.txt';
const NOTES_DIR = 'docs/releases';
/** What the notes of a version that older apps cannot read must say. */
export const UPDATE_WARNING = 'Update every device';

type Json = Record<string, unknown>;
type ToJson = (schema: unknown, options: Json) => unknown;
const isToJson = (value: unknown): value is ToJson => typeof value === 'function';
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const childrenOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The event type or other fixed value that tells one choice of a union from the others. */
function nameOf(choice: unknown): string {
  const properties = isJson(choice) && isJson(choice.properties) ? choice.properties : {};
  for (const key of ['type', 'method', 'kind', 'mode', 'status']) {
    const field = properties[key];
    if (isJson(field) && typeof field.const === 'string') return `<${field.const}>`;
  }
  return '';
}

/** Every field and every fixed value of a JSON schema, one text for each. */
export function wordsOf(schema: unknown, path = ''): string[] {
  if (!isJson(schema)) return [];
  const fixed = 'const' in schema ? [schema.const] : childrenOf(schema.enum);
  const fields = isJson(schema.properties) ? Object.entries(schema.properties) : [];
  const choices = ['anyOf', 'oneOf', 'allOf'].flatMap((key) => childrenOf(schema[key]));
  return [
    ...fixed.map((value) => `${path} = ${String(value)}`),
    ...fields.flatMap(([key, field]) => [`${path}.${key}`, ...wordsOf(field, `${path}.${key}`)]),
    ...choices.flatMap((choice) => wordsOf(choice, path + nameOf(choice))),
    ...wordsOf(schema.items, `${path}[]`),
    ...wordsOf(schema.additionalProperties, `${path}.*`),
  ];
}

/** What the schemas in `schemaSrc` let a device read when it pulls the changes of a group. */
export async function readableWords(schemaSrc: string): Promise<string[]> {
  const load = (file: string): Promise<Json> => import(pathToFileURL(file).href);
  const zod = createRequire(join(REPO_ROOT, 'packages/schema/package.json')).resolve('zod/mini');
  const { toJSONSchema } = await load(zod);
  const { PullResponse } = await load(join(schemaSrc, 'index.ts'));
  if (!isToJson(toJSONSchema)) throw new Error('zod/mini has no toJSONSchema');
  const schema = toJSONSchema(PullResponse, { unrepresentable: 'any', io: 'input' });
  return [...new Set(wordsOf(schema))].sort();
}

const numbersOf = (version: string) => version.split('.').map(Number);

/** The version of the newest release notes, published or not. */
export function newestNotes(files: readonly string[]): string {
  const versions = files.flatMap((f) => /^(\d+\.\d+(?:\.\d+)?)\.md$/.exec(f)?.[1] ?? []);
  const newest = versions.sort((a, b) => {
    const [x, y] = [numbersOf(a), numbersOf(b)];
    return [0, 1, 2].map((i) => (y[i] ?? 0) - (x[i] ?? 0)).find((by) => by !== 0) ?? 0;
  })[0];
  if (newest === undefined) throw new Error(`No release notes in ${NOTES_DIR}`);
  return newest;
}

interface Contract {
  /** The version that `words` were read from. */
  released: string;
  words: readonly string[];
}

/** What is wrong when the app now writes `now`, or null. */
export function contractProblem(
  before: Contract,
  now: readonly string[],
  notes: { version: string; text: string },
): string | null {
  const known = new Set(before.words);
  const added = now.filter((word) => !known.has(word));
  if (added.length === 0 || notes.version === before.released) return null;
  if (notes.text.includes(UPDATE_WARNING)) return null;
  return [
    `Apps on ${before.released} stop syncing a group that holds any of these:`,
    ...added.map((word) => `  ${word}`),
    `Say "${UPDATE_WARNING} in a group before ..." in ${NOTES_DIR}/${notes.version}.md.`,
    `If a version after ${before.released} already has them, record it: pnpm contract:released v<it>`,
  ].join('\n');
}

export function readReleased(root = REPO_ROOT): Contract {
  const [released = '', ...words] = readFileSync(join(root, RELEASED_FILE), 'utf8')
    .trimEnd()
    .split('\n');
  return { released, words };
}

export function readNotes(root = REPO_ROOT): { version: string; text: string } {
  const version = newestNotes(readdirSync(join(root, NOTES_DIR)));
  return { version, text: readFileSync(join(root, NOTES_DIR, `${version}.md`), 'utf8') };
}

async function main([tag]: string[]): Promise<void> {
  if (tag === undefined || !/^v\d/.test(tag)) {
    console.error('Usage: pnpm contract:released v<version>');
    process.exitCode = 1;
    return;
  }
  // Inside packages/schema, so the old files find the installed zod.
  const parent = resolve(REPO_ROOT, 'packages/schema/node_modules/.cache');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'released-'));
  try {
    const archive = execFileSync('git', ['archive', tag, 'packages/schema/src'], {
      cwd: REPO_ROOT,
      maxBuffer: 64 * 1024 * 1024,
    });
    execFileSync('tar', ['-x', '-C', dir], { input: archive });
    const words = await readableWords(join(dir, 'packages/schema/src'));
    writeFileSync(join(REPO_ROOT, RELEASED_FILE), `${[tag.slice(1), ...words].join('\n')}\n`);
    console.log(`${RELEASED_FILE}: ${words.length} words of ${tag}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
