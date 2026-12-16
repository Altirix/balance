import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import {
  buildDraft,
  parseModelOutput,
  ScanRuntimeError,
  sniffScanImage,
  type ScanRuntime,
} from '@balance/api';
import { CurrencyCode, ScanDraft } from '@balance/schema';
import { z } from 'zod/mini';
import { scoreReceipt, summarize, type ModelSummary, type ReceiptOutcome } from './score';

/** The expected file next to an image: `receipt.jpg` has `receipt.expected.json`. */
const ExpectedFile = z.object({
  /** The group currency for the draft. Default: the currency of the expected draft. */
  base_currency: z.optional(CurrencyCode),
  draft: ScanDraft,
});

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/** One receipt image with its expected draft. */
export interface EvalCase {
  name: string;
  bytes: Uint8Array;
  mime: NonNullable<ReturnType<typeof sniffScanImage>>;
  baseCurrency: string;
  expected: ScanDraft;
}

/** What `loadCases` found. `skipped` lists images with no usable expected file or type. */
export interface LoadedCases {
  cases: EvalCase[];
  skipped: string[];
}

/**
 * Reads a folder of receipt images. Each `name.jpg`, `name.jpeg`, `name.png`, or `name.webp` needs
 * a `name.expected.json` with `{ "base_currency": "EUR", "draft": { ... } }`, where `draft` has
 * the shape of a scan draft. The type of an image comes from its first bytes, not its name.
 */
export function loadCases(dir: string): LoadedCases {
  const cases: EvalCase[] = [];
  const skipped: string[] = [];
  for (const file of readdirSync(dir).sort()) {
    const ext = extname(file).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;
    const name = file.slice(0, file.length - ext.length);
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    const mime = sniffScanImage(bytes);
    let expected: z.infer<typeof ExpectedFile> | null = null;
    try {
      const raw: unknown = JSON.parse(readFileSync(join(dir, `${name}.expected.json`), 'utf8'));
      const parsed = ExpectedFile.safeParse(raw);
      if (parsed.success) expected = parsed.data;
    } catch {
      expected = null;
    }
    if (mime === null || expected === null) {
      skipped.push(file);
      continue;
    }
    cases.push({
      name,
      bytes,
      mime,
      baseCurrency: expected.base_currency ?? expected.draft.currency,
      expected: expected.draft,
    });
  }
  return { cases, skipped };
}

/** Options of `evaluateModel`. */
export interface EvaluateOptions {
  model: string;
  runtime: ScanRuntime;
  cases: readonly EvalCase[];
  /** Most milliseconds for one receipt. */
  timeoutMs: number;
  /** Clock in milliseconds. Default: `Date.now`. */
  now?: () => number;
  /** Called after each receipt, for a progress line. */
  onReceipt?: (outcome: ReceiptOutcome) => void;
}

/**
 * Runs every receipt through the runtime one by one, with the same adapter, prompt, and reader
 * as the API, and scores the drafts. A receipt that gives no draft is a failure with a reason.
 */
export async function evaluateModel(options: EvaluateOptions): Promise<ModelSummary> {
  const now = options.now ?? (() => Date.now());
  const outcomes: ReceiptOutcome[] = [];
  for (const c of options.cases) {
    const started = now();
    let outcome: ReceiptOutcome;
    try {
      const answer = await options.runtime.infer(
        [{ bytes: c.bytes, mime: c.mime }],
        AbortSignal.timeout(options.timeoutMs),
      );
      const output = parseModelOutput(answer);
      const built = output === null ? null : buildDraft(output, c.baseCurrency);
      outcome =
        built === null
          ? { name: c.name, ok: false, reason: 'bad_output', millis: now() - started }
          : {
              name: c.name,
              ok: true,
              score: scoreReceipt(c.expected, built.draft),
              millis: now() - started,
              warnings: built.warnings.length,
            };
    } catch (err) {
      const reason =
        err instanceof ScanRuntimeError
          ? err.reason
          : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
            ? 'timeout'
            : 'error';
      outcome = { name: c.name, ok: false, reason, millis: now() - started };
    }
    outcomes.push(outcome);
    options.onReceipt?.(outcome);
  }
  const expectedItems = new Map(options.cases.map((c) => [c.name, c.expected.items.length]));
  return summarize(options.model, outcomes, expectedItems);
}
