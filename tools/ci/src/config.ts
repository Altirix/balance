/** What the tools/ci scripts share: where things are, JSON files, and how a script starts. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** A config file of tools/ci, such as `badges.config.json`. */
export function toolConfig<T>(name: string): T {
  return readJson<T>(resolve(PACKAGE_ROOT, name));
}

/** Settings for the request audit, from request-audit.config.json. */
export interface AuditConfig {
  /** Extra origins (for example "https://example.com") that pages may contact. */
  allowedOrigins: string[];
  /** Page paths the audit opens. */
  defaultPaths: string[];
  /** Extra wait in milliseconds after network idle. */
  settleMs: number;
}

/** Runs `main` when the file at `url` is the script that was started, not when a test imports it. */
export function runIfMain(url: string, main: () => void | Promise<void>): void {
  if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(url)) {
    void main();
  }
}
