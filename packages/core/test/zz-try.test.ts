import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { readReceiptLayout } from '../src/receipt/text/layout';
it('x', () => {
  const r = readReceiptLayout(readFileSync('/tmp/claude-0/s/564667834174/scratchpad/full.txt','utf8'), { currency: 'GBP', locale: 'en' });
  console.log(r.lines.length, r.codedRows, JSON.stringify(r.totals));
  for (const l of r.lines) console.log(l.name, l.itemNumber, l.quantity, l.unitMinor, l.lineMinor, l.altLineMinor, l.taxCode, l.discountOf);
});
