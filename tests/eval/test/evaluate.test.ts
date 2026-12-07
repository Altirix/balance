import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { ScanRuntime } from '@balance/api';
import { ScanRuntimeError } from '@balance/api';
import { evaluateModel, loadCases } from '../src/evaluate';

const IMAGES = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/receipts/images');

/** A fake model: answers by the size of the image, so each receipt gets its own text. */
function fakeRuntime(answers: Record<string, string>, bySize: Map<number, string>): ScanRuntime {
  return {
    maxPhotos: 1,
    async infer(images) {
      const name = bySize.get(images[0]?.bytes.length ?? -1);
      if (name === undefined) throw new Error('unknown image');
      const answer = answers[name];
      if (answer === undefined) throw new ScanRuntimeError('runtime_error');
      return answer;
    },
  };
}

describe('loadCases', () => {
  it('reads the three receipts of the fixtures with their expected drafts', () => {
    const { cases, skipped } = loadCases(IMAGES);
    expect(skipped).toEqual([]);
    expect(cases.map((c) => [c.name, c.mime, c.baseCurrency])).toEqual([
      ['cafe-eur', 'image/webp', 'EUR'],
      ['diner-usd', 'image/png', 'USD'],
      ['shop-eur', 'image/jpeg', 'EUR'],
    ]);
    expect(cases[2]?.expected.total_minor).toBe(721);
  });

  it('skips an image with no expected file and a file that is not an image', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-'));
    try {
      writeFileSync(
        join(dir, 'lonely.png'),
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      writeFileSync(join(dir, 'fake.jpg'), 'not an image');
      writeFileSync(join(dir, 'fake.expected.json'), '{"draft":{}}');
      writeFileSync(join(dir, 'notes.txt'), 'x');
      const { cases, skipped } = loadCases(dir);
      expect(cases).toEqual([]);
      expect(skipped.sort()).toEqual(['fake.jpg', 'lonely.png']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('evaluateModel', () => {
  const { cases } = loadCases(IMAGES);
  const bySize = new Map(cases.map((c) => [c.bytes.length, c.name]));
  const answerFor = (name: string): string => {
    const c = cases.find((x) => x.name === name);
    if (c === undefined) throw new Error('no case');
    return JSON.stringify({
      currency: c.expected.currency,
      items: c.expected.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        line_price: (i.line_minor / 100).toFixed(2),
      })),
      tax: (c.expected.tax_minor / 100).toFixed(2),
      tip: (c.expected.tip_minor / 100).toFixed(2),
      discount: (c.expected.discount_minor / 100).toFixed(2),
      total: ((c.expected.total_minor ?? 0) / 100).toFixed(2),
    });
  };

  it('scores a model that reads every receipt right', async () => {
    const runtime = fakeRuntime(
      Object.fromEntries(cases.map((c) => [c.name, answerFor(c.name)])),
      bySize,
    );
    const seen: string[] = [];
    const s = await evaluateModel({
      model: 'perfect',
      runtime,
      cases,
      timeoutMs: 1000,
      onReceipt: (o) => seen.push(`${o.name}:${o.ok}`),
    });
    expect(seen).toEqual(['cafe-eur:true', 'diner-usd:true', 'shop-eur:true']);
    expect(s).toMatchObject({
      model: 'perfect',
      receipts: 3,
      failed: 0,
      successRate: 1,
      itemsExact: 1,
      itemsPrice: 1,
      tax: 1,
      tip: 1,
      discount: 1,
      total: 1,
      currency: 1,
    });
  });

  it('scores wrong answers, a bad answer, and a runtime failure', async () => {
    const wrong = JSON.parse(answerFor('shop-eur')) as Record<string, unknown>;
    wrong.total = '9.99';
    wrong.tax = '0.00';
    const runtime = fakeRuntime(
      {
        'shop-eur': JSON.stringify(wrong),
        'diner-usd': 'sorry, I cannot do that',
        // 'cafe-eur' has no answer: the fake runtime fails it
      },
      bySize,
    );
    let t = 0;
    const s = await evaluateModel({
      model: 'weak',
      runtime,
      cases,
      timeoutMs: 1000,
      now: () => (t += 1000),
    });
    expect(s.receipts).toBe(3);
    expect(s.failed).toBe(2);
    expect(s.total).toBe(0);
    expect(s.tax).toBe(0);
    expect(s.itemsExact).toBeCloseTo((2 * 3) / (3 + 3 + 2 + 3), 10);
    expect(s.medianSeconds).toBe(1);
  });

  it('names a timeout', async () => {
    const slow: ScanRuntime = {
      maxPhotos: 1,
      infer: (_image, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    };
    const reasons: string[] = [];
    await evaluateModel({
      model: 'slow',
      runtime: slow,
      cases: cases.slice(0, 1),
      timeoutMs: 30,
      onReceipt: (o) => reasons.push(o.ok ? 'ok' : o.reason),
    });
    expect(reasons).toEqual(['timeout']);
  });
});
