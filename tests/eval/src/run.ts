/**
 * Evaluation of receipt scan models (M5-10, decision O10). A script for the operator, not part of
 * the normal test run. It sends every receipt image of a folder to the scan runtime in your
 * environment, once for each model, and prints a table of how many items, taxes, tips, and
 * totals each model got right.
 *
 *   set -a; . config/scan.env; set +a
 *   pnpm --filter @balance/eval eval -- --dir tests/fixtures/receipts/images --models qwen2.5vl:7b,gemma3:12b
 *
 * The image goes only to `SCAN_RUNTIME_URL`. The script has no other address and no default.
 * It was never run against a real model: the machine that wrote it has no GPU.
 */
import { createOpenAiRuntime, parseScanConfig } from '@balance/api';
import { evaluateModel, loadCases } from './evaluate';
import { formatTable, type ModelSummary } from './score';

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
        'Reads SCAN_RUNTIME_URL, SCAN_MODEL, SCAN_API_KEY, SCAN_TIMEOUT_SECONDS, ' +
        'SCAN_RESPONSE_FORMAT from the environment (config/scan.env).',
    );
    process.exit(dir === undefined && !args.includes('--help') ? 1 : 0);
  }
  const models = (option(args, '--models') ?? process.env.SCAN_MODEL ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '');
  if (models.length === 0) {
    console.error('Give a model: --models a,b or SCAN_MODEL in the environment.');
    process.exit(1);
  }
  if (process.env.SCAN_RUNTIME_URL === undefined || process.env.SCAN_RUNTIME_URL.trim() === '') {
    console.error('SCAN_RUNTIME_URL is not set. Load config/scan.env first.');
    process.exit(1);
  }

  const { cases, skipped } = loadCases(dir);
  for (const file of skipped) console.warn(`skipped ${file}: no readable image or expected file`);
  if (cases.length === 0) {
    console.error('No receipt with an expected file found.');
    process.exit(1);
  }

  const summaries: ModelSummary[] = [];
  for (const model of models) {
    const issues: string[] = [];
    const env: Record<string, string | undefined> = { ...process.env, SCAN_MODEL: model };
    const config = parseScanConfig((key) => {
      const v = env[key]?.trim();
      return v === undefined || v === '' ? undefined : v;
    }, issues);
    if (config === null) {
      console.error(issues.join('\n'));
      process.exit(1);
    }
    console.log(`\nModel ${model}: ${cases.length} receipts`);
    summaries.push(
      await evaluateModel({
        model,
        runtime: createOpenAiRuntime({ config }),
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
