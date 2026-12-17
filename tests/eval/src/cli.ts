/** What the eval scripts share: paths, options, the local photos, and how a script starts. */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseScanConfig,
  scanModelKey,
  scanRuntimeOf,
  type ScanConfig,
  type ScanRuntime,
} from '@balance/api';

/** The repository root. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** The eval package: its own dependencies and local models live here. */
export const EVAL_ROOT = join(ROOT, 'tests/eval');

/** The truth file of the one real receipt (its photos stay local, never in the repository). */
export const DEFAULT_TRUTH = join(
  ROOT,
  'packages/core/test/receipt/fixtures/uk-warehouse.truth.json',
);

/** The value after `name` on the command line. */
export function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

/**
 * The photos of `--dir` (sorted) and the `--truth` file. Null, after saying why, when the folder
 * or its photos are missing: local photos are not in the repository.
 */
export function localPhotos(
  args: readonly string[],
): { dir: string; truthFile: string; files: string[] } | null {
  const dir = resolve(option(args, '--dir') ?? join(EVAL_ROOT, 'local-receipts/costco-uk'));
  const truthFile = resolve(option(args, '--truth') ?? DEFAULT_TRUTH);
  if (!existsSync(dir)) {
    console.log(`skipped: no photo folder at ${dir} (local photos are not in the repository)`);
    return null;
  }
  const files = readdirSync(dir)
    .filter((f) => ['.jpg', '.jpeg', '.png', '.webp'].includes(extname(f).toLowerCase()))
    .sort();
  if (files.length === 0) {
    console.log(`skipped: no photos in ${dir}`);
    return null;
  }
  return { dir, truthFile, files };
}

/** The scan settings of the Claude API provider: these keys of the environment, and no other. */
/**
 * Launch options for Playwright's Chromium: `CHROMIUM_PATH` points at a browser of the machine
 * when the one Playwright pins is not installed.
 */
export function chromiumOptions(): { executablePath?: string } {
  const path = process.env.CHROMIUM_PATH;
  return path === undefined ? {} : { executablePath: path };
}

export function anthropicEnv(keys: readonly string[]): Record<string, string> {
  const env: Record<string, string> = { SCAN_PROVIDER: 'anthropic' };
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value !== undefined && value !== '') env[key] = value;
  }
  return env;
}

/**
 * The model call of the server reader that the environment chooses, as the API would make it:
 * `SCAN_PROVIDER` (default `anthropic`) and that provider's keys (config/api.env.example). With
 * `model`, the provider's model key is set to it. Throws with the problems of a bad setting.
 */
export function serverRuntime(model?: string): { runtime: ScanRuntime; config: ScanConfig } {
  const provider = (process.env.SCAN_PROVIDER ?? '').trim().toLowerCase() || 'anthropic';
  const overrides: Record<string, string> = { SCAN_PROVIDER: provider };
  const modelKey = scanModelKey(provider);
  if (model !== undefined && modelKey !== undefined) overrides[modelKey] = model;
  const get = (key: string) => {
    const value = (overrides[key] ?? process.env[key])?.trim();
    return value === '' ? undefined : value;
  };
  const issues: string[] = [];
  const config = parseScanConfig(get, issues);
  if (config === null) throw new Error(issues.join('\n'));
  return { runtime: scanRuntimeOf(config), config };
}

/** True when the environment sets up a server reader: a provider, or a Claude API key. */
export function serverReaderSet(): boolean {
  return (
    (process.env.SCAN_PROVIDER ?? '').trim() !== '' ||
    (process.env.ANTHROPIC_API_KEY ?? '').trim() !== ''
  );
}

/** Runs `main` when the file at `url` is the script that was started, not when it is imported. */
export function runIfMain(url: string, main: () => Promise<void> | void): void {
  if (process.argv[1] === undefined || resolve(process.argv[1]) !== fileURLToPath(url)) return;
  Promise.resolve()
    .then(main)
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
