import { it } from 'vitest';
import { mergeReceiptPages, readReceiptLayout } from '../../src/index';
import { syntheticPages } from './fixtures/uk-warehouse-pages';
it('x', () => {
  const pages = syntheticPages().map((p, i) => readReceiptLayout(p, { currency: 'GBP', locale: 'en' }, i));
  const m = mergeReceiptPages(pages, { currency: 'GBP' });
  console.log(JSON.stringify(m.checks), m.warnings.map((w) => w.code + ' ' + w.message).join('\n'));
  console.log(m.lines.filter((l) => l.doubtful || l.altLineMinor !== null).map((l) => `${l.name} ${l.lineMinor} ${l.altLineMinor} ${l.doubtful}`).join('\n'));
});
