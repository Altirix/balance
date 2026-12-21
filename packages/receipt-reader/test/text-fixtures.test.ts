import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { type OcrPage } from '../src/index';
import { parseReceiptText } from './parse-text';
import type { ReceiptTextLocale } from '../src/text/types';

/*
 * Realistic English receipts as OCR text (tests/fixtures/receipts/ocr). Each `<name>.txt` (plain
 * text) or `<name>.ocr.json` (OCR lines with confidence and boxes) has a `<name>.expected.json`
 * with the currency, the locale, and the exact draft, warnings, item lines, and confidence.
 */

const DIR = new URL('../../../tests/fixtures/receipts/ocr/', import.meta.url);

interface Expected {
  currency: string;
  locale: ReceiptTextLocale;
  draft: unknown;
  warnings: unknown[];
  item_lines: number[][];
  confidence: unknown;
}

function fixtures(): { name: string; input: OcrPage | string; expected: Expected }[] {
  return readdirSync(fileURLToPath(DIR))
    .filter((f) => f.endsWith('.txt') || f.endsWith('.ocr.json'))
    .sort()
    .map((file) => {
      const name = file.replace(/\.(txt|ocr\.json)$/, '');
      const raw = readFileSync(new URL(file, DIR), 'utf8');
      const input = file.endsWith('.json') ? (JSON.parse(raw) as OcrPage) : raw;
      const expected = JSON.parse(
        readFileSync(new URL(`${name}.expected.json`, DIR), 'utf8'),
      ) as Expected;
      return { name, input, expected };
    });
}

describe('OCR receipt fixtures', () => {
  const all = fixtures();

  it('has the fixture set of the brief', () => {
    expect(all.map((f) => f.name)).toEqual([
      'cafe-quantities',
      'discounts-coupons',
      'empty',
      'noisy-ocr',
      'non-receipt',
      'split-columns',
      'uk-supermarket',
      'us-restaurant',
      'wrapped-names',
      'yen-ramen',
    ]);
  });

  it.each(all.map((f) => [f.name, f] as const))('%s', (_name, fixture) => {
    const result = parseReceiptText(fixture.input, {
      currency: fixture.expected.currency,
      locale: fixture.expected.locale,
    });
    expect(ScanDraft.safeParse(result.draft).success).toBe(true);
    expect(result.draft).toEqual(fixture.expected.draft);
    expect(result.warnings).toEqual(fixture.expected.warnings);
    expect(result.item_lines).toEqual(fixture.expected.item_lines);
    expect(result.confidence).toEqual(fixture.expected.confidence);
  });

  it('reads every receipt fixture so that the items and extras sum to the total', () => {
    for (const fixture of all) {
      const result = parseReceiptText(fixture.input, {
        currency: fixture.expected.currency,
        locale: fixture.expected.locale,
      });
      const mismatch = result.warnings.some((w) => w.code === 'total_mismatch');
      expect(mismatch, fixture.name).toBe(false);
    }
  });

  it('reads the split-column receipt the same in text order without boxes', () => {
    const fixture = all.find((f) => f.name === 'split-columns');
    const page = fixture?.input as OcrPage;
    const withBoxes = parseReceiptText(page, { currency: 'EUR', locale: 'en' });
    // The same lines as rows (as a better OCR would give them), without boxes.
    const rows = [
      'PIZZERIA NAPOLI',
      'Via Roma 12',
      'Margherita 9,50',
      'Diavola 11,00',
      'Tiramisu 6,50',
      'Sparkling water 3,00',
      'Total 30,00',
      'VISA 30,00',
    ];
    const plain = parseReceiptText(rows.join('\n'), { currency: 'EUR', locale: 'en' });
    expect(plain.draft).toEqual(withBoxes.draft);
  });
});
