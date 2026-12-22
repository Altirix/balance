import { everyExpense } from '@balance/core';
import { newId, type ReceiptPicture } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { draftFromExpense, buildExpensePayload } from '../src/features/expenses/form';
import { evaluateSplit } from '../src/features/expenses/split';
import { buildExportFile, buildExpensesCsv, buildPrintModel } from '../src/features/export';
import { prepareImport } from '../src/features/import';
import { receiptPayload } from './receipt-support';
import { world } from './world';

/*
 * The receipt pictures and line positions of an item split (03 Data model, I24) through the
 * other paths: the JSON export keeps them, a restore drops them (the photos are not in the
 * file), and the CSV, print, activity, and edit paths still work with them.
 */

const NOW = new Date('2026-12-05T10:00:00.000Z');

/**
 * A group with a saved receipt that has two kept pictures and a position on every line; the first
 * line has two places.
 */
function receiptLog() {
  const log = world({ name: 'Flat', members: ['Ana', 'Ben'] });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
  const built = receiptPayload({
    payer: ana,
    assigned: { Pizza: [[ben, 1]], Beer: [[ana, 1]], Salad: [[ben, 1]], Water: [[ana, 1]] },
  });
  const expenseId = newId();
  const pictures: ReceiptPicture[] = [newId(), newId()].map((id, i) => ({
    attachment_id: id as never,
    top: i * 15_000,
  }));
  const split = built.payload.split;
  if (split.method !== 'item') throw new Error('item split expected');
  const placeOf = (picture: number, y: number) => ({
    picture,
    box: { x0: 300, y0: y, x1: 9600, y1: y + 500 },
  });
  // The first line is an item printed twice, combined into one line with both places.
  const items = split.inputs.items.map((line, i) => ({
    ...line,
    position: placeOf(i % 2, 1000 + i * 600),
    ...(i === 0 ? { positions: [placeOf(0, 1000), placeOf(1, 4000)] } : {}),
  }));
  const payload = {
    ...built.payload,
    split: { ...split, inputs: { ...split.inputs, items, receipt_pictures: pictures } },
  };
  log.add(expenseId, 'expense.created', 'expense', payload);
  for (const p of pictures) {
    log.add(p.attachment_id, 'attachment.added', 'attachment', {
      owner_type: 'expense',
      owner_id: expenseId,
      mime: 'image/webp',
      bytes: 12_000,
      width: 900,
      height: 1500,
      sha256: 'c'.repeat(64),
    });
  }
  return { log, expenseId, payload, pictures, ana, ben };
}

describe('receipt pictures in the exports', () => {
  it('keeps them in the JSON export, and a restore drops them with the same money', () => {
    const { log, expenseId } = receiptLog();
    const file = buildExportFile({ confirmed: log.events, pending: [], now: NOW });
    const text = JSON.stringify(file);
    expect(text).toContain('receipt_pictures');
    expect(text).toContain('"position"');
    const prepared = prepareImport(text, 'device-of-restorer');
    if (!prepared.ok) throw new Error(`refused: ${prepared.code}`);
    const created = prepared.replay.find((e) => e.entity_id === expenseId);
    const inputs = (created?.payload as { split: { inputs: Record<string, unknown> } }).split
      .inputs;
    expect(inputs.receipt_pictures).toBeUndefined();
    expect(text).toContain('"positions"');
    expect(
      (inputs.items as Record<string, unknown>[]).every(
        (i) => !('position' in i || 'positions' in i),
      ),
    ).toBe(true);
    // The money is untouched.
    const before = log.state.expenses[expenseId]?.data;
    const after = created?.payload as typeof before;
    expect(after?.shares).toEqual(before?.shares);
    expect(after?.amount).toBe(before?.amount);
    expect(prepared.replay.some((e) => e.type === 'attachment.added')).toBe(false);
  });

  it('builds the CSV and the print model of a receipt with pictures', () => {
    const { log } = receiptLog();
    const csv = buildExpensesCsv(log.state, everyExpense(log.state));
    expect(csv.rowCount).toBe(1);
    expect(csv.text).toContain('Dinner');
    expect(csv.text).not.toContain('receipt_pictures');
    const model = buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-04-02');
    expect(JSON.stringify(model)).toContain('Dinner');
  });

  it('shows the receipt in the activity log without a line about positions', () => {
    const { log } = receiptLog();
    const model = buildActivity({
      groupId: log.groupId,
      events: log.events as unknown as LooseEvent[],
      outbox: [],
    });
    const text = JSON.stringify(model.entries);
    expect(text).toContain('Dinner');
    expect(text).not.toMatch(/position|receipt_pictures/);
  });
});

describe('receipt pictures when the expense is edited', () => {
  const ctx = (ids: string[]) => ({
    total: null,
    refund: false,
    currency: 'GBP',
    groupMemberIds: ids,
  });

  it('keeps the positions of unchanged lines and the list of pictures', () => {
    const { payload, pictures, ana, ben } = receiptLog();
    const draft = draftFromExpense(payload, 'GBP');
    expect(draft.split.items.receiptPictures).toEqual(pictures);
    const evaluation = evaluateSplit(draft.split, ctx([ana, ben]));
    const again = evaluation.split;
    if (again?.method !== 'item' || payload.split.method !== 'item') throw new Error('item');
    expect(again.inputs.receipt_pictures).toEqual(pictures);
    expect(again.inputs.items.map((i) => i.position)).toEqual(
      payload.split.inputs.items.map((i) => i.position),
    );
    const rebuilt = buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: [ana, ben] });
    expect(rebuilt.shares).toEqual(payload.shares);
  });

  it('loads every place of a combined line back, and a line without them stays as it was', () => {
    const { payload, ana, ben } = receiptLog();
    if (payload.split.method !== 'item') throw new Error('item');
    const stored = payload.split.inputs.items;
    const draft = draftFromExpense(payload, 'GBP');
    const [combined, single] = draft.split.items.lines;
    expect(combined?.positions).toEqual(stored[0]?.positions);
    expect(single).toBeDefined();
    expect(single).not.toHaveProperty('positions');
    const again = evaluateSplit(draft.split, ctx([ana, ben])).split;
    if (again?.method !== 'item') throw new Error('item');
    expect(again.inputs.items.map((i) => i.positions)).toEqual(stored.map((i) => i.positions));
  });

  it('drops the position with its line, and the others keep theirs', () => {
    const { payload, ana, ben } = receiptLog();
    const draft = draftFromExpense(payload, 'GBP');
    const [, ...rest] = draft.split.items.lines;
    const edited = { ...draft.split, items: { ...draft.split.items, lines: rest } };
    const again = evaluateSplit(edited, ctx([ana, ben])).split;
    if (again?.method !== 'item' || payload.split.method !== 'item') throw new Error('item');
    expect(again.inputs.items.map((i) => i.position)).toEqual(
      payload.split.inputs.items.slice(1).map((i) => i.position),
    );
  });
});
