import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Settings for the request audit, read from request-audit.config.json. */
export interface AuditConfig {
  /** Extra origins (for example "https://example.com") that pages may contact. */
  allowedOrigins: string[];
  /** Page paths opened by the runtime audit when none are given. */
  defaultPaths: string[];
  /** Extra wait in milliseconds after network idle. */
  settleMs: number;
  /** Files or directories (relative to the repo root) for the static scan. */
  sourceGlobs: string[];
}

const here = dirname(fileURLToPath(import.meta.url));

/** Absolute path of the tools/ci package. */
export const PACKAGE_ROOT = resolve(here, '..');

/** Absolute path of the repository root. */
export const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');

/** Absolute path of the default config file. */
export const DEFAULT_CONFIG_PATH = resolve(PACKAGE_ROOT, 'request-audit.config.json');

function stringList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`config: "${name}" must be an array of strings`);
  }
  return value as string[];
}

/** Validate an unknown value and return it as an AuditConfig. Throws on bad shape. */
export function parseConfig(raw: unknown): AuditConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('config: expected a JSON object');
  }
  const r = raw as Record<string, unknown>;
  const allowedOrigins = stringList(r.allowedOrigins, 'allowedOrigins').map((o) => {
    try {
      return new URL(o).origin;
    } catch {
      throw new Error(`config: invalid origin "${o}"`);
    }
  });
  const settleMs = r.settleMs;
  if (typeof settleMs !== 'number' || !Number.isFinite(settleMs) || settleMs < 0) {
    throw new Error('config: "settleMs" must be a non-negative number');
  }
  return {
    allowedOrigins,
    defaultPaths: stringList(r.defaultPaths, 'defaultPaths'),
    settleMs,
    sourceGlobs: stringList(r.sourceGlobs, 'sourceGlobs'),
  };
}

/** Read and validate the config file at the given path. */
export async function loadConfig(path: string = DEFAULT_CONFIG_PATH): Promise<AuditConfig> {
  return parseConfig(JSON.parse(await readFile(path, 'utf8')));
}
