import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { readLayoutRow, prepareLayout } from '../src/receipt/text/layout';
import { prepareLocale } from '../src/receipt/text/analyze';
import { localeTable } from '../src/receipt/text/locale';
it('d', () => {
  const lay = prepareLayout(prepareLocale(localeTable('en')));
  const f = process.env.DBG_FILE!;
  for (const t of readFileSync(f, 'utf8').split('\n')) console.log(JSON.stringify(readLayoutRow(t, 2, lay)).slice(0, 110).padEnd(110), '<<', t);
});
