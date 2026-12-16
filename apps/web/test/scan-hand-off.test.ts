import { MemberId, newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { scanDraftOf } from '../src/features/scan/hand-off';
import { editLine, reviewFromScan, type ReviewState } from '../src/features/scan/review';
import { gbpDraft } from './scan-support';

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
    const out = scanDraftOf(editLine(review, cake, { price: '2,0x' }), ctx);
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
    const out = scanDraftOf(editLine(review, tea, { price: '' }), ctx);
    expect(out.draft.split.items.lines.map((l) => l.price)).toEqual(['', '2.00', '-1.00']);
    expect(Object.values(out.lineKeys)).toEqual(review.lines.map((l) => l.key));
  });
});
