import { MemberId, newId, type ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import type { ItemLineDraft } from '../src/features/expenses/split';
import { partsOf } from '../src/features/scan/combine';
import { copyFacts, copyRuns, keepBoth, removeCopy } from '../src/features/scan/duplicates';
import { attachRows, startSession, type CompareSession } from '../src/features/scan/compare';
import {
  addGhost,
  flagsOfLine,
  scanFlags,
  useRead,
  type GhostLine,
  type LineFlag,
} from '../src/features/scan/flags';
import { scanDraftOf, type ScanHandOff } from '../src/features/scan/hand-off';
import { reviewFromScan, type ReviewState } from '../src/features/scan/review';
import { gbpDraft } from './scan-support';

const ana = MemberId.parse(newId());
const defaults = { date: '2026-12-15', payerId: ana, currency: 'GBP' };
const item = (name: string, line_minor: number) => ({
  name,
  quantity: 1,
  unit_minor: line_minor,
  line_minor,
});

/** A device reading, a server reading of the same photos, and the form made from the device's. */
function scanned(device: ScanDraft, server: ScanDraft | null, checkItems: number[] = []) {
  const compare: CompareSession | null =
    server === null
      ? null
      : startSession(
          {
            device: { draft: device, warnings: [], key: 'k' },
            server: { draft: server, warnings: [], key: 'k' },
          },
          'a',
        );
  const extras = { checkItems, checkLines: [], notes: [], suggestServer: false };
  const base: ReviewState = {
    ...reviewFromScan(device, [], defaults, extras),
    source: 'device',
  };
  const review = compare === null ? base : attachRows(base, compare);
  return { review, compare, form: scanDraftOf(review) };
}

const named = (form: ScanHandOff, flags: Record<string, readonly LineFlag[]>) =>
  Object.fromEntries(
    form.draft.split.items.lines.flatMap(partsOf).map((p) => [p.name, flags[p.id] ?? []]),
  );

describe('flags of a reading in the form', () => {
  it('say where the two readers differ, which line only one found, and add a ghost line', () => {
    const { review, compare, form } = scanned(
      gbpDraft({ items: [item('Tea', 500), item('Cake', 200)], total_minor: 840 }),
      gbpDraft({ items: [item('Tea', 500), item('Cake', 275), item('Scone', 150)] }),
    );
    const flags = scanFlags(form, review, compare, 840);
    const cake = { name: 'Cake', quantity: 1 };
    expect(named(form, flags.lines)).toEqual({
      Tea: [],
      Cake: [
        {
          reason: 'differ',
          reads: { device: { ...cake, price: '2.00' }, server: { ...cake, price: '2.75' } },
        },
      ],
    });
    expect(flags.ghosts).toEqual([
      {
        rowId: expect.any(String),
        reader: 'server',
        value: { name: 'Scone', price: '1.50', quantity: 1 },
        afterId: form.draft.split.items.lines[1]?.id,
      },
    ]);

    // Add puts the line under Cake, and the ghost becomes a line only the server found.
    const ghost = flags.ghosts[0] as (typeof flags.ghosts)[number];
    const added = addGhost(form, ghost, new Map());
    expect(added.draft.split.items.lines.map((l) => [l.name, l.price])).toEqual([
      ['Tea', '5.00'],
      ['Cake', '2.00'],
      ['Scone', '1.50'],
    ]);
    const again = scanFlags(added, review, compare, 840);
    expect(again.ghosts).toEqual([]);
    expect(named(added, again.lines).Scone).toEqual([
      { reason: 'only', reader: 'server', value: ghost.value },
    ]);

    // Use takes one reader's value into the line.
    const cakeId = form.draft.split.items.lines[1]?.id as string;
    const used = useRead(form.draft.split.items, cakeId, { ...cake, price: '2.75' }, new Map());
    expect(used.lines.map((l) => l.price)).toEqual(['5.00', '2.75']);
    const many = useRead(
      form.draft.split.items,
      cakeId,
      {
        name: 'Cakes',
        price: '4.00',
        quantity: 2,
      },
      new Map(),
    );
    expect(many.lines[1]).toMatchObject({ name: 'Cakes', quantity: 2 });
    // A line found only by the device, and a ghost at the top of the list.
    const only = scanned(
      gbpDraft({ items: [item('Tea', 500), item('Cake', 200)] }),
      gbpDraft({ items: [item('Cake', 200)] }),
    );
    const onlyFlags = scanFlags(only.form, only.review, only.compare, null);
    expect(named(only.form, onlyFlags.lines).Tea).toMatchObject([
      { reason: 'only', reader: 'device' },
    ]);
    const top = scanned(
      gbpDraft({ items: [item('Cake', 200)] }),
      gbpDraft({ items: [item('Bun', 90), item('Cake', 200)] }),
    );
    const [bun] = scanFlags(top.form, top.review, top.compare, null).ghosts;
    expect(bun).toMatchObject({ value: { name: 'Bun' }, afterId: null });
    const withBun = addGhost(top.form, bun as GhostLine, new Map());
    expect(withBun.draft.split.items.lines.map((l) => l.name)).toEqual(['Bun', 'Cake']);
  });

  it('point at the line that may be why the total is off, with the price that fixes it', () => {
    const device = gbpDraft({ items: [item('Tea', 500), item('Cake', 200)], total_minor: 915 });
    const server = gbpDraft({ items: [item('Tea', 500), item('Cake', 275)], total_minor: 915 });
    const { review, compare, form } = scanned(device, server);
    expect(form.printedTotal).toBe(915);
    const flags = scanFlags(form, review, compare, 840);
    expect(named(form, flags.lines).Cake?.[0]).toEqual({ reason: 'total', guess: '2.75' });
    // With no second reading, the one line read with doubt is the suspect.
    const unsure = scanned(device, null, [1]);
    expect(named(unsure.form, scanFlags(unsure.form, unsure.review, null, 840).lines)).toEqual({
      Tea: [],
      Cake: [{ reason: 'total', guess: '2.75' }, { reason: 'unsure' }],
    });
    // Two doubtful lines: no guess. Items over the total: the guess goes down.
    const two = scanned(device, null, [0, 1]);
    expect(
      Object.values(scanFlags(two.form, two.review, null, 840).lines).flat(),
    ).not.toContainEqual(expect.objectContaining({ reason: 'total' }));
    const over = scanned({ ...device, total_minor: 800 }, null, [1]);
    expect(named(over.form, scanFlags(over.form, over.review, null, 840).lines).Cake?.[0]).toEqual({
      reason: 'total',
      guess: '1.60',
    });
    expect(scanFlags(form, review, compare, 915).lines).not.toHaveProperty('total');
  });

  it('mark the second copy of a stretch read twice, and remove it or keep both', () => {
    const { review, form } = scanned(
      gbpDraft({
        items: [item('Tea', 250), item('Cake', 200), item('Tea', 250), item('Cake', 200)],
        total_minor: 1040,
      }),
      null,
    );
    const flags = scanFlags(form, review, null, 1040);
    const [tea, cake] = form.draft.split.items.lines as [ItemLineDraft, ItemLineDraft];
    expect(partsOf(tea)).toHaveLength(2);
    const [run] = copyRuns(form, review);
    if (run === undefined) throw new Error('no copy found');
    expect(flagsOfLine(flags, tea)).toEqual([{ reason: 'twice', run }]);
    expect(flagsOfLine(flags, cake)).toEqual([{ reason: 'twice', run }]);

    // What removing the copy changes, against the receipt's own figures.
    expect(copyFacts(form, review, run, 1040)).toEqual({
      itemsBefore: 4,
      itemsAfter: 2,
      totalBefore: 1040,
      totalAfter: 590,
      printedItems: null,
      printedTotal: 1040,
    });
    expect(copyFacts(form, review, run, null)).toBeNull();
    const removed = removeCopy(form, run);
    expect(removed.draft.split.items.lines.map((l) => [l.name, l.price, l.quantity ?? 1])).toEqual([
      ['Tea', '2.50', 1],
      ['Cake', '2.00', 1],
    ]);
    expect(Object.values(scanFlags(removed, review, null, 590).lines).flat()).toEqual([]);

    // Keep both: the copy stays, unflagged, also after a reload.
    const kept = keepBoth(form, run);
    expect(kept.draft.split.items.lines).toEqual(form.draft.split.items.lines);
    expect(copyRuns(kept, review)).toEqual([]);
    expect(Object.values(scanFlags(kept, review, null, 1040).lines).flat()).toEqual([]);
  });
});
