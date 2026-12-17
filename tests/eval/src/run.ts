/**
 * Evaluation of the server reader (D20, D35). A script for the operator, not part of the normal
 * test run. It sends every receipt image of a folder to the server reader that the environment
 * chooses, once for each model, and prints a table of how many items, taxes, tips, and totals each
 * model got right.
 *
 *   ANTHROPIC_API_KEY=... pnpm --filter @balance/eval eval -- \
 *     --dir tests/fixtures/receipts/images [--models claude-haiku-5-5,claude-sonnet-5-5]
 *
 *   SCAN_PROVIDER=openai-compatible SCAN_OPENAI_BASE_URL=... SCAN_OPENAI_API_KEY=... \
 *   SCAN_OPENAI_SENT_TO=... pnpm --filter @balance/eval eval -- --dir ... --models a,b
 *
 * The settings are those of the API (`SCAN_PROVIDER`, default `anthropic`, and that provider's
 * keys, read by `parseScanConfig`): the images go only to that provider, with the same adapter,
 * prompt, and output reader as the API. Running it sends the images to the provider, and it may
 * bill each one. Run it once for each endpoint and model members may use: not every endpoint or
 * model takes images or a JSON schema.
 */
import { evaluateModel, loadCases } from './evaluate';
import { formatTable, type ModelSummary } from './score';
import { option, runIfMain, serverRuntime } from './cli';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = option(args, '--dir');
  if (dir === undefined || args.includes('--help')) {
    console.log(
      'Usage: eval --dir <folder with receipt images and .expected.json files> [--models a,b]\n' +
        'Reads SCAN_PROVIDER (default anthropic) and its keys from the environment ' +
        '(config/api.env.example). Sends the images to that provider.',
    );
    process.exit(dir === undefined && !args.includes('--help') ? 1 : 0);
  }
  const models = (option(args, '--models') ?? '')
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
    const { runtime, config } = serverRuntime(model);
    console.log(`\nModel ${config.model}: ${cases.length} receipts`);
    summaries.push(
      await evaluateModel({
        model: config.model,
        runtime,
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

runIfMain(import.meta.url, main);
