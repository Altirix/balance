import { MemberId, newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  addDifferenceLine,
  printedTotalGap,
  scanDraftOf,
  itemsSumAsAmount,
  type ScanHandOff,
} from '../src/features/scan/hand-off';
import { reviewFromScan, type ReviewState } from '../src/features/scan/review';
import { gbpDraft, withLine } from './scan-support';

const ana = MemberId.parse(newId());
const ctx = { groupMemberIds: [ana] };
const reading = (draft = gbpDraft()): ReviewState => ({
  ...reviewFromScan(draft, [], { date: '2026-12-15', payerId: ana, currency: 'GBP' }),
  title: 'Corner cafe',
});

describe('a reading handed to the expense form', () => {
  it('opens on Items with the lines core reads, no one on them, and the receipt fields', () => {
    const review = reading();
    const out = scanDraftOf(review, ctx);
    const { draft } = out;
    expect(draft.split.method).toBe('item');
    expect(draft.split.included).toEqual([]);
    expect(draft.split.items.lines.map((l) => [l.name, l.price, l.quantity, l.assignees])).toEqual([
      ['Tea', '5.00', 2, []],
      ['Cake', '2.00', undefined, []],
    ]);
    expect(draft.split.items.tax).toBe('1.40');
    expect(draft).toMatchObject({ amount: '8.40', title: 'Corner cafe', payerId: ana });
    expect(out).toMatchObject({ currency: 'GBP', printedTotal: 840 });
    expect(Object.values(out.lineKeys)).toEqual(review.lines.map((l) => l.key));
  });

  it('keeps the text of a line that does not read, for the person to fix in the form', () => {
    const review = reading();
    const cake = review.lines[1]?.key as string;
    const out = scanDraftOf(withLine(review, cake, { price: '2,0x' }), ctx);
    expect(out.draft.amount).toBe('');
    expect(out.printedTotal).toBeNull();
    expect(out.draft.split.items.lines.map((l) => [l.name, l.price])).toEqual([
      ['Tea', '5.00'],
      ['Cake', '2,0x'],
    ]);
    expect(out.draft.split.items.tax).toBe('1.40');
    expect(Object.values(out.lineKeys)).toHaveLength(2);
  });

  it('pairs only the item lines when core folds a discount line into the receipt discount', () => {
    const review = reading(gbpDraft({ discount_minor: 100, total_minor: 740 }));
    expect(review.lines.map((l) => l.kind)).toContain('discount');
    const out = scanDraftOf(review, ctx);
    expect(out.draft.split.items.lines.map((l) => l.name)).toEqual(['Tea', 'Cake']);
    const items = review.lines.filter((l) => l.kind === 'item').map((l) => l.key);
    expect(Object.values(out.lineKeys)).toEqual(items);
  });
  it('keeps a discount line as a line below 0 when the review does not read', () => {
    const review = reading(gbpDraft({ discount_minor: 100, total_minor: 740 }));
    const tea = review.lines[0]?.key as string;
    const out = scanDraftOf(withLine(review, tea, { price: '' }), ctx);
    expect(out.draft.split.items.lines.map((l) => l.price)).toEqual(['', '2.00', '-1.00']);
    expect(Object.values(out.lineKeys)).toEqual(review.lines.map((l) => l.key));
  });
});

describe('the total check of a reading in the form', () => {
  const printed = (total: number): ScanHandOff => ({
    ...scanDraftOf(reading(), ctx),
    printedTotal: total,
  });
  const last = (form: ScanHandOff) => form.draft.split.items.lines.at(-1);

  it('is even when the items reach the printed total or either is unknown', () => {
    expect(printedTotalGap(printed(840), 840)).toEqual({ kind: 'even' });
    expect(printedTotalGap(printed(840), null)).toEqual({ kind: 'even' });
    const form = printed(840);
    expect(addDifferenceLine(form, 840, 'Difference')).toBe(form);
    expect(itemsSumAsAmount(form, null)).toBe(form);
  });

  it('adds a line for the difference, negative when the items are over', () => {
    const short = addDifferenceLine(printed(900), 840, 'Difference');
    expect(printedTotalGap(printed(900), 840)).toEqual({ kind: 'left', gap: 60 });
    expect(last(short)).toMatchObject({ name: 'Difference', price: '0.60', assignees: [] });
    expect(short.draft.amount).toBe('9.00');
    const over = addDifferenceLine(printed(800), 840, 'Difference');
    expect(last(over)).toMatchObject({ price: '-0.40' });
    expect(over.draft.amount).toBe('8.00');
  });

  it('takes the sum of the items and sets the printed total aside', () => {
    const out = itemsSumAsAmount(printed(900), 840);
    expect(out.draft.amount).toBe('8.40');
    expect(out.printedTotal).toBeNull();
    expect(printedTotalGap(out, 840)).toEqual({ kind: 'even' });
  });
});
