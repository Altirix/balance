/**
 * Evaluation of the server reader (D20, D35). A script for the operator, not part of the normal
 * test run. It sends every receipt image of a folder to the Claude API provider, once for each
 * model, and prints a table of how many items, taxes, tips, and totals each model got right.
 *
 *   ANTHROPIC_API_KEY=... pnpm --filter @balance/eval eval -- \
 *     --dir tests/fixtures/receipts/images [--models claude-haiku-5-5,claude-sonnet-5-5]
 *
 * The settings are those of the API (SCAN_PROVIDER=anthropic, read by `parseScanConfig`): the
 * image goes only to the Claude API, with the same adapter, prompt, and output reader as the API.
 * Running it sends the images to the provider, and it bills each one.
 */
import { createAnthropicRuntime, parseScanConfig, type AnthropicScanConfig } from '@balance/api';
import { evaluateModel, loadCases } from './evaluate';
import { formatTable, type ModelSummary } from './score';

/** The keys passed on from the environment, as in claude-receipts.ts. */
const PASSED_KEYS = [
  'ANTHROPIC_API_KEY',
  'SCAN_ANTHROPIC_MAX_TOKENS',
  'SCAN_ANTHROPIC_TIMEOUT_SECONDS',
  'SCAN_TIMEOUT_SECONDS',
  'SCAN_RESPONSE_FORMAT',
] as const;

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = option(args, '--dir');
  if (dir === undefined || args.includes('--help')) {
    console.log(
      'Usage: eval --dir <folder with receipt images and .expected.json files> [--models a,b]\n' +
        `Reads ${PASSED_KEYS.join(', ')} and SCAN_ANTHROPIC_MODEL from the environment ` +
        '(config/api.env.example). Sends the images to the Claude API.',
    );
    process.exit(dir === undefined && !args.includes('--help') ? 1 : 0);
  }
  const models = (option(args, '--models') ?? process.env.SCAN_ANTHROPIC_MODEL ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '');

  const { cases, skipped } = loadCases(dir);
  for (const file of skipped) console.warn(`skipped ${file}: no readable image or expected file`);
  if (cases.length === 0) {
    console.error('No receipt with an expected file found.');
    process.exit(1);
  }

  const summaries: ModelSummary[] = [];
  // No model given: the default model of the provider.
  for (const model of models.length === 0 ? [undefined] : models) {
    const env: Record<string, string> = { SCAN_PROVIDER: 'anthropic' };
    for (const key of PASSED_KEYS) {
      const value = process.env[key]?.trim();
      if (value !== undefined && value !== '') env[key] = value;
    }
    if (model !== undefined) env.SCAN_ANTHROPIC_MODEL = model;
    const issues: string[] = [];
    const config = parseScanConfig((key) => env[key], issues);
    if (config === null) {
      console.error(issues.join('\n'));
      process.exit(1);
    }
    console.log(`\nModel ${config.model}: ${cases.length} receipts`);
    summaries.push(
      await evaluateModel({
        model: config.model,
        runtime: createAnthropicRuntime({
          config: config as AnthropicScanConfig,
        }),
        cases,
        timeoutMs: config.timeoutMs,
        onReceipt: (o) =>
          console.log(
            `  ${o.name}: ${o.ok ? 'draft' : `failed (${o.reason})`} in ${(o.millis / 1000).toFixed(1)} s`,
          ),
      }),
    );
  }
  console.log(`\n${formatTable(summaries)}\n`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
