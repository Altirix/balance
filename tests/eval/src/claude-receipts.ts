/**
 * Accuracy of the hosted scan provider on real photos. A script for a developer, not part of the
 * normal test run. It sends all photos of a folder, in name order, as one scan job through the
 * same adapter, prompt, and output reader as the API, then scores the draft against a ground
 * truth file with the metrics of receipt-photos.ts.
 *
 *   ANTHROPIC_API_KEY=... pnpm --filter @balance/eval claude-receipts -- \
 *     [--dir tests/eval/local-receipts/costco-uk] \
 *     [--truth packages/core/test/receipt/fixtures/uk-warehouse.truth.json]
 *
 * Optional settings: SCAN_ANTHROPIC_MODEL, SCAN_ANTHROPIC_MAX_TOKENS, SCAN_TIMEOUT_SECONDS,
 * SCAN_ANTHROPIC_TIMEOUT_SECONDS (see deploy/README.md).
 *
 * The photos hold personal data. They stay in the git-ignored tests/eval/local-receipts folder and
 * are read from there only: the script never copies or writes them. Running it sends them to the
 * provider. With no key, or no photo folder, it prints a note and ends with code 0.
 *
 * The draft has no item number field. A number printed in the name is split off for the score
 * (draft-layout.ts). The `numbers` column is low when the model leaves the numbers out.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDraft,
  createAnthropicRuntime,
  parseModelOutput,
  type AnthropicScanConfig,
  parseScanConfig,
  sniffScanImage,
  ScanRuntimeError,
  type ScanImage,
} from '@balance/api';
import { SCAN_MAX_PHOTOS } from '@balance/schema';
import { draftToLayout } from './draft-layout';
import { formatScore, scoreLines, scoreTotals, type ReceiptTruth } from './receipt-truth';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Largest photo the provider takes (its limit is about 5 MB a picture). */
const MAX_PHOTO_BYTES = 5_000_000;

/** The settings the script passes on. Nothing else of the environment reaches the config. */
const PASSED_KEYS = [
  'ANTHROPIC_API_KEY',
  'SCAN_ANTHROPIC_MODEL',
  'SCAN_ANTHROPIC_MAX_TOKENS',
  'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
  'SCAN_TIMEOUT_SECONDS',
] as const;

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = resolve(option(args, '--dir') ?? join(ROOT, 'tests/eval/local-receipts/costco-uk'));
  const truthFile = resolve(
    option(args, '--truth') ??
      join(ROOT, 'packages/core/test/receipt/fixtures/uk-warehouse.truth.json'),
  );
  if ((process.env.ANTHROPIC_API_KEY ?? '').trim() === '') {
    console.log('skipped: ANTHROPIC_API_KEY is not set');
    return;
  }
  if (!existsSync(dir)) {
    console.log(`skipped: no photo folder at ${dir} (local photos are not in the repository)`);
    return;
  }
  const files = readdirSync(dir)
    .filter((f) => ['.jpg', '.jpeg', '.png', '.webp'].includes(extname(f).toLowerCase()))
    .sort();
  if (files.length === 0) {
    console.log(`skipped: no photos in ${dir}`);
    return;
  }
  if (files.length > SCAN_MAX_PHOTOS) {
    console.error(`${files.length} photos: one job takes at most ${SCAN_MAX_PHOTOS}`);
    process.exit(1);
  }

  const images: ScanImage[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    const mime = sniffScanImage(bytes);
    if (mime === null) {
      console.error(`${file}: not a JPEG, PNG, or WebP picture`);
      process.exit(1);
    }
    if (bytes.byteLength > MAX_PHOTO_BYTES) {
      console.error(
        `${file}: ${bytes.byteLength} bytes, above ${MAX_PHOTO_BYTES}. Make it smaller.`,
      );
      process.exit(1);
    }
    images.push({ bytes, mime });
  }

  const env: Record<string, string> = { SCAN_PROVIDER: 'anthropic' };
  for (const key of PASSED_KEYS) {
    const value = process.env[key]?.trim();
    if (value !== undefined && value !== '') env[key] = value;
  }
  const issues: string[] = [];
  const config = parseScanConfig((key) => env[key], issues);
  if (config === null || issues.length > 0) {
    console.error(issues.join('\n'));
    process.exit(1);
  }

  const truth = JSON.parse(readFileSync(truthFile, 'utf8')) as ReceiptTruth;
  const runtime = createAnthropicRuntime({
    config: config as AnthropicScanConfig,
  });
  console.log(`model ${config.model}: ${files.length} photos as one job`);
  const started = Date.now();
  let answer: string;
  try {
    answer = await runtime.infer(images, AbortSignal.timeout(config.timeoutMs));
  } catch (err) {
    // A reason code and a fixed detail word only: never a provider body, never the key.
    if (err instanceof ScanRuntimeError) {
      console.error(`failed: ${err.reason} (${err.detail ?? 'no detail'})`);
    } else {
      console.error('failed: the job timed out or was stopped');
    }
    process.exit(1);
  }
  const seconds = (Date.now() - started) / 1000;
  const output = parseModelOutput(answer);
  const built = output === null ? null : buildDraft(output, truth.currency);
  if (built === null) {
    console.error('failed: the answer is not valid model output');
    process.exit(1);
  }
  const { lines, totals, pricesIncludeTax } = draftToLayout(built.draft);
  console.log(formatScore('draft', scoreLines(lines, truth.lines)));
  console.log(
    `totals: ${Object.entries(scoreTotals(totals, truth.totals))
      .map(([k, v]) => `${k} ${v ? 'ok' : 'wrong'}`)
      .join(', ')}`,
  );
  console.log(
    `prices include tax: ${String(pricesIncludeTax)} (truth ${String(truth.totals.pricesIncludeTax)})`,
  );
  console.log(
    `draft: ${built.draft.items.length} items, total ${String(built.draft.total_minor)}; warnings ${built.warnings.map((w) => w.code).join(' ') || 'none'}`,
  );
  console.log(`time: ${seconds.toFixed(1)} s`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
