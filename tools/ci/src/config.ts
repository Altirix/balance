/** What the tools/ci scripts share: where things are, JSON files, and how a script starts. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');

/** JSON the repository writes itself, trusted to have the shape `T`. */
export const parseJson = <T>(text: string) => JSON.parse(text) as T;
export const readJson = <T>(path: string) => parseJson<T>(readFileSync(path, 'utf8'));

/** A config file of tools/ci, such as `badges.config.json`. */
export const toolConfig = <T>(name: string) => readJson<T>(resolve(PACKAGE_ROOT, name));

/** Runs `main` when the file at `url` is the script that was started, not when a test imports it. */
export function runIfMain(url: string, main: () => void | Promise<void>): void {
  if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(url)) {
    void main();
  }
}

type Guard = (value: unknown) => boolean;
type Shaped<S> = {
  [K in keyof S]: S[K] extends (value: unknown) => value is infer T ? T : unknown;
};

export const isText = (value: unknown): value is string => typeof value === 'string';
export const isNumber = (value: unknown): value is number => typeof value === 'number';
export const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);

/** Whether `value` is an object whose fields each pass their guard in `shape`. */
export function hasShape<S extends Record<string, Guard>>(
  value: unknown,
  shape: S,
): value is Shaped<S> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.entries(shape).every(([key, is]) => is(Reflect.get(value, key)))
  );
}
