import {
  MAX_RECEIPT_FEES,
  MAX_RECEIPT_TAX_GROUPS,
  newId,
  type ItemTaxGroup,
} from '@balance/schema';
import { amountToInputText } from './format';
import { parseAmountText, parseScaled } from './money-input';
import { defaultServiceSplit } from './service-split';
import type { FeeDraft, ItemLineDraft, ItemsDraft } from './split-draft';

/*
 * The tax lines of Assign items (board ScanManualTax). A receipt's tax is `tax`; its tax groups
 * say which part belongs to the lines of each tax code (04 section 3.11). Here a tax line that
 * applies to some items is a tax group with its own code, and its ticked items carry that code. A
 * tax line that applies to all items is the tax no group names: core shares it over the items
 * without a code, so with other tax lines it covers the items they do not tick. An item has one
 * code, so it is ticked on at most one tax line.
 */

/** One tax line: a group (`code`), or the tax that applies to all other items (`code` null). */
export interface TaxLine {
  code: string | null;
  /** Minor units. */
  amount: number;
  /** As stored on a group ("23", "5.5"); null when not typed or on the all-items line. */
  rate: string | null;
}

/** Rate scale: percent with 4 decimals, as `TaxRatePercent` allows. */
const RATE_DECIMALS = 4;
const RATE_MAX = 100 * 10 ** RATE_DECIMALS;

function minorOf(text: string, currency: string): number {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : 0;
}

function groupsOf(items: ItemsDraft): ItemTaxGroup[] {
  return items.taxGroups ?? [];
}

/** The tax no group names, in minor units. */
export function untypedTax(items: ItemsDraft, currency: string): number {
  const named = groupsOf(items).reduce((sum, g) => sum + g.amount, 0);
  return Math.max(0, minorOf(items.tax, currency) - named);
}

/** The tax lines: each group, then the all-items line when it has tax. */
export function taxLines(items: ItemsDraft, currency: string): TaxLine[] {
  const lines: TaxLine[] = groupsOf(items).map((g) => ({
    code: g.code,
    amount: g.amount,
    rate: g.rate ?? null,
  }));
  const rest = untypedTax(items, currency);
  return rest > 0 ? [...lines, { code: null, amount: rest, rate: null }] : lines;
}

/** Sum of the prices a tax line applies to: its ticked items, or the items with no code. */
export function taxBase(items: ItemsDraft, code: string | null, currency: string): number {
  return items.lines
    .filter((l) => (l.taxCode ?? null) === code)
    .reduce((sum, l) => sum + Math.max(0, minorOf(l.price, currency)), 0);
}

/**
 * The amount of a rate on a base: "23" on 690 gives 159. With `included`, the base already holds
 * the tax: "20" on 1200 gives 200. Null when the rate is not valid.
 */
export function amountAtRate(base: number, rate: string, included = false): number | null {
  const scaled = parseScaled(rate, RATE_DECIMALS, RATE_MAX);
  if (scaled === null) return null;
  const whole = 100 * 10 ** RATE_DECIMALS;
  return Math.round((base * scaled) / (included ? whole + scaled : whole));
}

/** Writes the tax lines back: the groups, and `tax` as the sum of every line. */
function withTax(items: ItemsDraft, groups: ItemTaxGroup[], untyped: number, currency: string) {
  const total = groups.reduce((sum, g) => sum + g.amount, untyped);
  return {
    ...items,
    taxGroups: groups,
    tax: total === 0 ? '' : amountToInputText(total, currency),
  };
}

/** Set the amount (and rate) of a tax line. */
export function setTaxLine(
  items: ItemsDraft,
  code: string | null,
  amount: number,
  rate: string | null,
  currency: string,
): ItemsDraft {
  if (code === null) return withTax(items, groupsOf(items), amount, currency);
  const groups = groupsOf(items).map((g) =>
    g.code === code ? { code, amount, ...(rate === null ? {} : { rate }) } : g,
  );
  return withTax(items, groups, untypedTax(items, currency), currency);
}

/** A code no group has yet: T1, T2, ... */
function freeCode(items: ItemsDraft): string {
  const used = new Set(groupsOf(items).map((g) => g.code));
  let n = 1;
  while (used.has(`T${n}`)) n += 1;
  return `T${n}`;
}

/** True while another tax line that ticks items can be added. */
export function canAddGroup(items: ItemsDraft): boolean {
  return groupsOf(items).length < MAX_RECEIPT_TAX_GROUPS;
}

/**
 * "Some items" on a tax line: the all-items tax becomes a group of its own, with no item ticked
 * yet. Returns the items and the new code.
 */
export function toSomeItems(
  items: ItemsDraft,
  currency: string,
): { items: ItemsDraft; code: string } {
  const code = freeCode(items);
  const amount = untypedTax(items, currency);
  const groups = [...groupsOf(items), { code, amount }];
  // It starts on every item the other lines leave free: never on no item at all.
  const lines = items.lines.map((l) => (l.taxCode === undefined ? { ...l, taxCode: code } : l));
  return { items: withTax({ ...items, lines }, groups, 0, currency), code };
}

/** "All items" on a tax line: its group goes, its items lose the code, its tax applies to all. */
export function toAllItems(items: ItemsDraft, code: string, currency: string): ItemsDraft {
  const group = groupsOf(items).find((g) => g.code === code);
  const groups = groupsOf(items).filter((g) => g.code !== code);
  const lines = items.lines.map((l) => (l.taxCode === code ? withoutCode(l) : l));
  const untyped = untypedTax(items, currency) + (group?.amount ?? 0);
  return withTax({ ...items, lines }, groups, untyped, currency);
}

function withoutCode(line: ItemLineDraft): ItemLineDraft {
  const rest = { ...line };
  delete rest.taxCode;
  return rest;
}

/** Tick or untick an item on a tax line. Ticking takes it off any other tax line. */
export function tickItem(items: ItemsDraft, code: string, lineId: string, on: boolean) {
  return {
    ...items,
    lines: items.lines.map((l) => {
      if (l.id !== lineId) return l;
      return on ? { ...l, taxCode: code } : withoutCode(l);
    }),
  };
}

/** Remove a tax line: its items lose the code. */
export function removeTaxLine(items: ItemsDraft, code: string | null, currency: string) {
  if (code === null) return withTax(items, groupsOf(items), 0, currency);
  const lines = items.lines.map((l) => (l.taxCode === code ? withoutCode(l) : l));
  const groups = groupsOf(items).filter((g) => g.code !== code);
  return withTax({ ...items, lines }, groups, untypedTax(items, currency), currency);
}

/** Drop the tax lines with no tax but `keep`: their items lose the code. Run when a line closes. */
export function dropEmptyGroups(
  items: ItemsDraft,
  currency: string,
  keep: string | null = null,
): ItemsDraft {
  return groupsOf(items)
    .filter((g) => g.amount === 0 && g.code !== keep)
    .reduce((acc, g) => removeTaxLine(acc, g.code, currency), items);
}

/** A typed rate as stored ("23", "5.5"), or null when it is not a valid rate. */
export function cleanRate(text: string): string | null {
  const scaled = parseScaled(text, RATE_DECIMALS, RATE_MAX);
  return scaled === null ? null : (scaled / 10 ** RATE_DECIMALS).toString();
}

/**
 * Add a tax line for some items, with no tax yet, on every item no other line holds, so it is
 * never on no item. Returns the new code.
 */
export function addTaxGroup(items: ItemsDraft): { items: ItemsDraft; code: string } {
  const code = freeCode(items);
  const lines = items.lines.map((l) => (l.taxCode === undefined ? { ...l, taxCode: code } : l));
  return { items: { ...items, lines, taxGroups: [...groupsOf(items), { code, amount: 0 }] }, code };
}

/** The rate an amount is of a base, to at most 2 decimals ("23", "5.5"); null on no base. */
export function rateOf(base: number, amount: number, included = false): string | null {
  // With the tax in the prices, the rate is on the part without it: 200 in 1200 is 20%.
  const net = included ? base - amount : base;
  if (net <= 0 || amount < 0) return null;
  const hundredths = Math.round((amount * 10000) / net);
  if (hundredths > 10000) return null;
  return (hundredths / 100).toString();
}

/** The receipt-level amounts other than tax and fees: tip and discount. */
export type ExtraField = 'tip' | 'discount';

/** An extra's amount in minor units; empty or not valid is 0. */
export function extraAmount(items: ItemsDraft, field: ExtraField, currency: string): number {
  return minorOf(items[field], currency);
}

/** The fees of the draft that count (amount above 0), each with its amount in minor units. */
export function feeAmounts(
  items: ItemsDraft,
  currency: string,
): { fee: FeeDraft; amount: number }[] {
  return (items.fees ?? []).flatMap((fee) => {
    const amount = minorOf(fee.amount, currency);
    return amount > 0 ? [{ fee, amount }] : [];
  });
}

/** The fees with an amount: an empty fee is dropped when another is added. */
function feesWithAmount(items: ItemsDraft, currency: string): FeeDraft[] {
  return (items.fees ?? []).filter((fee) => minorOf(fee.amount, currency) > 0);
}

/** True while another fee fits on the receipt (at most `MAX_RECEIPT_FEES`). */
export function canAddFee(items: ItemsDraft, currency: string): boolean {
  return feesWithAmount(items, currency).length < MAX_RECEIPT_FEES;
}

/** A new unnamed fee at the end, split by item value; empty fees go. Its ID opens its sheet. */
export function addFee(items: ItemsDraft, currency: string): { items: ItemsDraft; id: string } {
  const fee: FeeDraft = { id: newId(), name: '', amount: '', split: defaultServiceSplit() };
  return { items: { ...items, fees: [...feesWithAmount(items, currency), fee] }, id: fee.id };
}

/** The fee `id` with `patch`. */
export function setFee(items: ItemsDraft, id: string, patch: Partial<FeeDraft>): ItemsDraft {
  return {
    ...items,
    fees: (items.fees ?? []).map((fee) => (fee.id === id ? { ...fee, ...patch } : fee)),
  };
}

/** The receipt without the fee `id`. */
export function removeFee(items: ItemsDraft, id: string): ItemsDraft {
  return { ...items, fees: (items.fees ?? []).filter((fee) => fee.id !== id) };
}
