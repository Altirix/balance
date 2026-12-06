import { it } from 'vitest';
import { mergeReceiptPages, readReceiptLayout } from '../../src/index';
import { sloppyCapture } from './fixtures/sloppy-capture';
const GBP = { currency: 'GBP', locale: 'en' } as const;
it('debug', () => {
  (globalThis as { MERGE_DEBUG?: boolean }).MERGE_DEBUG = true;
  const [kind, seedText] = (process.env.CASE ?? 'none#3').split('#');
  const c = sloppyCapture(Number(seedText), { repeat: kind as 'none' });
  const read = c.pages.map((p, i) => readReceiptLayout(p, GBP, i));
  console.log('windows', JSON.stringify(c.windows), c.tags);
  read.forEach((p, i) =>
    console.log('page', i, p.lines.map((l) => `${l.itemNumber ?? '-'}:${l.lineMinor}`).join(' ')),
  );
  const m = mergeReceiptPages(read, GBP);
  const want = c.truth.lines.map((l) => `${l.itemNumber}:${l.lineMinor}`);
  const got = m.lines.map((l) => `${l.itemNumber ?? '-'}:${l.lineMinor}${l.doubtful ? '?' : ''}`);
  let i = 0;
  while (i < want.length && i < got.length && got[i]?.replace('?', '') === want[i]) i += 1;
  console.log('diff at', i, 'want', want.slice(Math.max(0, i - 3), i + 6).join(' '));
  console.log('diff at', i, 'got ', got.slice(Math.max(0, i - 3), i + 6).join(' '));
  console.log('order', m.order.join(','), 'checks', m.checks.map((c) => c.name + (c.ok ? '+' : '-')).join(' '));
  console.log(m.warnings.map((w) => `${w.code}: ${w.message}`).join('\n'));
});
