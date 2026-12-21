import type { RowChoice } from '@balance/receipt-reader';
import { MemberId, newId, type ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { newItemLine, type ItemLineDraft } from '../src/features/expenses/split';
import { combineWith, partsOf } from '../src/features/scan/combine';
import {
  applyTotals,
  attachRows,
  chooseAll,
  chooseTotals,
  reviewFromSession,
  startSession,
  type CompareSession,
} from '../src/features/scan/compare';
import { scanDraftOf, type ScanHandOff } from '../src/features/scan/hand-off';
import { rebaseForm } from '../src/features/scan/rebase';
import { reviewFromScan, type ReviewState } from '../src/features/scan/review';
import { gbpDraft } from './scan-support';

const ana = MemberId.parse(newId());
const item = (name: string, line_minor: number) => ({
  name,
  quantity: 1,
  unit_minor: line_minor,
  line_minor,
});
const device = gbpDraft({ items: [item('Tea', 500), item('Cake', 200)], total_minor: 840 });
const server: ScanDraft = gbpDraft({
  items: [item('Tea', 500), item('Cake', 275), item('Scone', 150)],
  tax_minor: 150,
  total_minor: 1075,
});

function start() {
  const session = startSession(
    {
      device: { draft: device, warnings: [], key: 'k' },
      server: { draft: server, warnings: [], key: 'k' },
    },
    'a',
  ) as CompareSession;
  const plain = reviewFromScan(device, [], { date: '2026-12-15', payerId: ana, currency: 'GBP' });
  const review: ReviewState = attachRows({ ...plain, source: 'device' }, session);
  return { session, review, form: scanDraftOf(review) };
}

const base = (review: ReviewState) => ({ review, form: scanDraftOf(review) });
const rowOf = (session: CompareSession, name: string) =>
  session.result.rows.find((r) => r.b?.name === name || r.a?.name === name)?.id as string;
const chooseRow = (session: CompareSession, id: string, choice: RowChoice): CompareSession => ({
  ...session,
  choices: { ...session.choices, rows: { ...session.choices.rows, [id]: choice } },
});
const shown = (form: ScanHandOff) => form.draft.split.items.lines.map((l) => [l.name, l.price]);
const edit = (form: ScanHandOff, name: string, patch: Partial<ItemLineDraft>): ScanHandOff => {
  const { split } = form.draft;
  const lines = split.items.lines.map((l) => (l.name === name ? { ...l, ...patch } : l));
  return {
    ...form,
    draft: { ...form.draft, split: { ...split, items: { ...split.items, lines } } },
  };
};

describe('a compare choice in the form', () => {
  it('takes a row where the line was not edited, keeps edited lines and adds a line that came back', () => {
    const { session, review, form } = start();
    const mine = edit(form, 'Tea', { name: 'Green tea' });
    const cake = chooseRow(session, rowOf(session, 'Cake'), 'b');
    const afterCake = reviewFromSession(cake, review);
    const one = rebaseForm(mine, base(review), base(afterCake));
    expect(shown(one)).toEqual([
      ['Green tea', '5.00'],
      ['Cake', '2.75'],
    ]);
    const scone = chooseRow(cake, rowOf(session, 'Scone'), 'b');
    const afterScone = reviewFromSession(scone, afterCake);
    const two = rebaseForm(one, base(afterCake), base(afterScone));
    expect(shown(two)).toEqual([
      ['Green tea', '5.00'],
      ['Cake', '2.75'],
      ['Scone', '1.50'],
    ]);
    // Every place still finds its review line, so its flags follow it.
    const keys = new Set(afterScone.lines.map((l) => l.key));
    expect(Object.values(two.lineKeys).every((k) => keys.has(k))).toBe(true);
    expect(Object.keys(two.lineKeys)).toHaveLength(3);

    // An edited line keeps its price when the row goes back; dropping a row drops an unedited line.
    const priced = edit(two, 'Cake', { price: '2.10' });
    const back = chooseRow(scone, rowOf(session, 'Cake'), 'a');
    const afterBack = reviewFromSession(back, afterScone);
    expect(shown(rebaseForm(priced, base(afterScone), base(afterBack)))[1]).toEqual([
      'Cake',
      '2.10',
    ]);
    const drop = chooseRow(scone, rowOf(session, 'Scone'), 'drop');
    const afterDrop = reviewFromSession(drop, afterScone);
    expect(shown(rebaseForm(two, base(afterScone), base(afterDrop)))).toHaveLength(2);
  });

  it('takes the totals of a side unless the charges were edited, and keeps a line added by hand', () => {
    const { session, review, form } = start();
    const added = {
      ...form,
      draft: {
        ...form.draft,
        split: {
          ...form.draft.split,
          items: {
            ...form.draft.split.items,
            lines: [...form.draft.split.items.lines, { ...newItemLine('Bag'), price: '0.10' }],
          },
        },
      },
    };
    const totals = chooseTotals(session, 'b');
    const after = applyTotals(review, totals);
    const out = rebaseForm(added, base(review), base(after));
    expect(out.draft.split.items.tax).toBe('1.50');
    expect(out.printedTotal).toBe(1075);
    expect(shown(out).at(-1)).toEqual(['Bag', '0.10']);
    const taxed = {
      ...added,
      draft: {
        ...added.draft,
        split: { ...added.draft.split, items: { ...added.draft.split.items, tax: '1.45' } },
      },
    };
    expect(rebaseForm(taxed, base(review), base(after)).draft.split.items.tax).toBe('1.45');
  });

  it('takes the whole result, matching lines by their compare rows, and keeps combined lines', () => {
    const { session, review, form } = start();
    const [tea, cake] = form.draft.split.items.lines as [ItemLineDraft, ItemLineDraft];
    const joined = {
      ...form,
      draft: {
        ...form.draft,
        split: {
          ...form.draft.split,
          items: combineWith(form.draft.split.items, tea.id, cake.id, 'GBP'),
        },
      },
    };
    const choices = chooseAll(session.result, 'b');
    const made = reviewFromSession({ ...session, choices }, review, choices);
    const out = rebaseForm(joined, base(review), base(made));
    const [both, scone] = out.draft.split.items.lines as [ItemLineDraft, ItemLineDraft];
    expect(partsOf(both).map((p) => [p.name, p.price])).toEqual([
      ['Tea', '5.00'],
      ['Cake', '2.75'],
    ]);
    expect(both.price).toBe('7.75');
    expect([scone.name, scone.price]).toEqual(['Scone', '1.50']);
  });
});
