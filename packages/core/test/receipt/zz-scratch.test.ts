import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { parseReceiptText } from '../../src/index';
const DIR = new URL('../../../../tests/fixtures/receipts/ocr/', import.meta.url);
it('dump', () => {
  const out: string[] = [];
  const cur: Record<string, string> = { 'uk-supermarket': 'GBP', 'cafe-quantities': 'EUR', 'split-columns': 'EUR', 'yen-ramen': 'JPY', 'wrapped-names': 'GBP' };
  for (const f of readdirSync(DIR).sort()) {
    if (f.endsWith('.expected.json')) continue;
    const name = f.replace(/\.(ocr\.json|txt)$/, '');
    const raw = readFileSync(new URL(f, DIR), 'utf8');
    const input = f.endsWith('.json') ? JSON.parse(raw) : raw;
    const r = parseReceiptText(input, { currency: cur[name] ?? 'USD', locale: 'en' });
    out.push('=== ' + name, JSON.stringify(r));
  }
  writeFileSync('/tmp/claude-0/s/564667834174/scratchpad/dump.txt', out.join('\n'));
});
