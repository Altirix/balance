import { optionalMinor } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  addFee,
  addTaxGroup,
  ALL_TAX,
  amountForRate,
  chargeRows,
  feeKey,
  itemsAtLimit,
  type ItemsDraft,
  itemsValue,
  linePrice,
  patchedLine,
  pickedExtra,
  pricesSum,
  rateForAmount,
  rowMark,
  rowToggles,
  setTaxIncluded,
  setTaxLine,
  startChargeTyping,
  taxKey,
  taxLines,
  tickTaxItem,
  tidiedFor,
  toggledItem,
  countOf,
  typeTaxAmount,
  typeTaxRate,
  withoutEmptyExtras,
} from '../src/features/expenses/split';
import { listAsk } from '../src/features/day-list';
import { membersMatching } from '../src/components/form/AddToSplitSheet';
import { saveFailureOf } from '../src/features/expenses/form';
import { StorageFullError } from '../src/db/store';

const EUR = 'EUR';

function receipt(): ItemsDraft {
  return {
    lines: [
      { id: 'a', name: 'Bacalhau', price: '12.00', assignees: [] },
      { id: 'b', name: 'Vinho', price: '8.00', assignees: ['ana'] },
    ],
    discount: '',
    tax: '',
    taxIncluded: false,
    tip: '',
  };
}

const members = [
  { id: 'ana', name: 'Ana' },
  { id: 'ben', name: 'Ben' },
];

describe('Assign items rules (features/expenses/items-view)', () => {
  it('reads line prices and their sum, skipping a price still being typed', () => {
    const items = patchedLine(receipt(), 'b', { price: '8.x' });
    expect(linePrice(receipt().lines[0]!, EUR)).toBe(1200);
    expect(pricesSum(receipt(), EUR)).toBe(2000);
    expect(linePrice({ ...receipt().lines[0]!, price: 'x' }, EUR)).toBeNull();
    expect(pricesSum(items, EUR)).toBe(1200);
  });

  it('gives an item to a person in group order and takes it back', () => {
    const given = toggledItem(receipt(), 'a', ['ben'], members);
    expect(given.lines[0]?.assignees).toEqual(['ben']);
    const both = toggledItem(toggledItem(given, 'a', ['ana'], members), 'a', ['ben'], members);
    expect(both.lines[0]?.assignees).toEqual(['ana']);
    expect(toggledItem(receipt(), 'missing', ['ana'], members)).toEqual(receipt());
  });

  it('gives an item that some of the people have to the rest, and keeps the counts', () => {
    const items = patchedLine(receipt(), 'b', { weights: { ana: 2 } });
    const [, line] = toggledItem(items, 'b', ['ana', 'ben'], members).lines;
    expect(line?.assignees).toEqual(['ana', 'ben']);
    expect(countOf(line!, 'ana')).toBe(2);
  });

  it('takes an item back from all of the people once they all have it', () => {
    const both = toggledItem(receipt(), 'a', ['ana', 'ben'], members);
    expect(toggledItem(both, 'a', ['ana', 'ben'], members).lines[0]?.assignees).toEqual([]);
  });

  it('drops a tip with no amount unless it is the row about to open', () => {
    const items = { ...receipt(), tip: '0' };
    expect(withoutEmptyExtras(items, EUR, null).tip).toBe('');
    expect(tidiedFor(items, EUR, { extra: 'tip' }).tip).toBe('');
    const fee = addFee(receipt(), EUR);
    expect(tidiedFor(fee.items, EUR, { extra: feeKey(fee.id) }).fees).toHaveLength(1);
    expect(tidiedFor(fee.items, EUR, null).fees ?? []).toHaveLength(0);
  });

  it('opens what a pick from "Add tax, tip or charge" adds', () => {
    expect(pickedExtra(receipt(), 'tip', EUR)).toEqual({ open: 'tip', items: receipt() });
    expect(pickedExtra(receipt(), 'tax', EUR).open).toBe(ALL_TAX);
    const taxed = setTaxLine(receipt(), null, 200, null, EUR);
    const group = pickedExtra(taxed, 'tax', EUR);
    expect(group.open).toMatch(/^tax:/);
    expect(group.open).not.toBe(ALL_TAX);
    const fee = pickedExtra(receipt(), 'service', EUR);
    expect(fee.items.fees).toHaveLength(1);
    expect(fee.open).toBe(feeKey(fee.items.fees?.[0]?.id ?? ''));
  });

  it('lists the charge rows, with the open one in its sheet', () => {
    const empty = chargeRows(receipt(), EUR, null);
    expect(empty).toEqual({ taxes: [], fees: [], fields: [], open: null });
    const opening = chargeRows(receipt(), EUR, ALL_TAX);
    expect(opening.taxes).toEqual([{ code: null, amount: 0, rate: null }]);
    expect(opening.open).toEqual({ tax: { code: null, amount: 0, rate: null } });
    const tipped = chargeRows({ ...receipt(), tip: '2.00' }, EUR, 'discount');
    expect(tipped.fields).toEqual(['discount', 'tip']);
    expect(tipped.open).toEqual({ field: 'discount' });
    expect(taxKey(null)).toBe(ALL_TAX);
    expect(taxKey('T1')).toBe('tax:T1');
  });

  it('marks rows and shows toggles only on a wide window with few members', () => {
    expect(rowMark('a', 'a', 'b')).toBe('open');
    expect(rowMark('b', 'a', 'b')).toBe('hover');
    expect(rowMark('c', 'a', 'b')).toBeNull();
    expect(rowToggles(true, members)).toBe(true);
    expect(rowToggles(false, members)).toBe(false);
    const many = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id }));
    expect(rowToggles(true, many)).toBe(false);
    expect(itemsAtLimit(receipt())).toBe(false);
  });
});

describe('charge typing (features/expenses/charge-edit)', () => {
  it('reads amounts with empty as zero and values the items', () => {
    expect(optionalMinor('', EUR)).toBe(0);
    expect(optionalMinor('1.5', EUR)).toBe(150);
    expect(optionalMinor('abc', EUR)).toBeNull();
    expect(itemsValue(receipt(), EUR)).toBe(2000);
  });

  it('fills the tax amount from a rate and the rate from an amount', () => {
    const start = startChargeTyping({ tax: { code: null, amount: 0, rate: null } }, receipt(), EUR);
    expect(start).toEqual({ amount: '', rate: '0', rateLeads: false });
    const rated = typeTaxRate(start, receipt(), null, '10', EUR);
    expect(rated.typing).toEqual({ amount: '2.00', rate: '10', rateLeads: true });
    expect(taxLines(rated.items ?? receipt(), EUR)[0]?.amount).toBe(200);
    const typed = typeTaxAmount(rated.typing, receipt(), null, '5.00', EUR);
    expect(typed.typing).toEqual({ amount: '5.00', rate: '25', rateLeads: false });
    const half = typeTaxAmount(start, receipt(), null, '5.', EUR);
    expect(half.typing.amount).toBe('5.');
  });

  it('keeps the text but not the items while the rate cannot be read', () => {
    const start = startChargeTyping({ tax: { code: null, amount: 0, rate: null } }, receipt(), EUR);
    const step = typeTaxRate(start, receipt(), null, 'x', EUR);
    expect(step).toEqual({ typing: { amount: '', rate: 'x', rateLeads: true }, items: null });
  });

  it('works the amount out again when an item is ticked under a leading rate', () => {
    const group = addTaxGroup(receipt());
    const line = { code: group.code, amount: 0, rate: null };
    const start = startChargeTyping({ tax: line }, group.items, EUR);
    const rated = typeTaxRate(start, group.items, group.code, '10', EUR);
    const items = rated.items ?? group.items;
    const ticked = tickTaxItem(
      rated.typing,
      items,
      { ...line, amount: 200 },
      { lineId: 'b', on: false },
      EUR,
    );
    expect(ticked.typing.amount).toBe('1.20');
    expect(ticked.items?.lines.find((l) => l.id === 'b')?.taxCode).toBeUndefined();
  });

  it('works the rate out again when tax is already in the prices', () => {
    const typing = { amount: '2.00', rate: '10', rateLeads: false };
    const step = setTaxIncluded(typing, receipt(), null, true, EUR);
    expect(step.items?.taxIncluded).toBe(true);
    expect(step.typing.rate).toBe('11.11');
  });

  it('fills a fee or tip and its rate of the items value from each other', () => {
    const tipped = { ...receipt(), tip: '2.00' };
    expect(startChargeTyping({ field: 'tip' }, tipped, EUR).rate).toBe('10');
    expect(rateForAmount(receipt(), EUR, '4.00')).toBe('20');
    expect(rateForAmount(receipt(), EUR, '0')).toBe('');
    expect(rateForAmount(receipt(), EUR, 'x')).toBeNull();
    expect(amountForRate(receipt(), EUR, '5')).toBe('1.00');
    expect(amountForRate(receipt(), EUR, 'x')).toBeNull();
    const fee = addFee(receipt(), EUR);
    expect(startChargeTyping({ fee: fee.id }, fee.items, EUR).rate).toBe('0');
  });
});

describe('small expense features', () => {
  it('reads what a route to the list asks for', () => {
    expect(listAsk(null)).toEqual({ restore: false, query: null });
    expect(listAsk('x')).toEqual({ restore: false, query: null });
    expect(listAsk({ restoreList: true, query: 'paid:ana' })).toEqual({
      restore: true,
      query: 'paid:ana',
    });
    expect(listAsk({ restoreList: 'yes', query: 3 })).toEqual({ restore: false, query: null });
  });

  it('finds members by name, ignoring case and accents', () => {
    const people = [{ name: 'Zoë' }, { name: 'Ben' }];
    expect(membersMatching(people, '  ')).toEqual({ searching: false, shown: people });
    expect(membersMatching(people, 'zoe').shown).toEqual([{ name: 'Zoë' }]);
    expect(membersMatching(people, 'x')).toEqual({ searching: true, shown: [] });
  });

  it('says a full device apart from any other save failure', () => {
    expect(saveFailureOf(new StorageFullError())).toBe('storageFull');
    expect(saveFailureOf(new Error('boom'))).toBe('error');
  });
});
