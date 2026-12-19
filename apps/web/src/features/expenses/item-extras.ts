import {
  MAX_RECEIPT_FEES,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_TAX_GROUPS,
  newId,
  type ItemTaxGroup,
} from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { toggleAssignee } from './item-people';
import type { MemberOption } from './members';
import { optionalMinor, parseScaled } from './money-input';
import { defaultServiceSplit } from './service-split';
import { linePrice, type FeeDraft, type ItemLineDraft, type ItemsDraft } from './split-draft';

/*
 * The rules of Assign items (boards ScanManual, ScanManualExtras, ScanManualTax): which row is
 * open, what closing one drops, a tap that gives an item to a person, and the tax, fee, discount
 * and tip rows under the items.
 *
 * A receipt's tax is `tax`; its tax groups say which part belongs to the lines of each tax code
 * (04 section 3.11). A tax line on some items is a group with its own code, carried by its ticked
 * items; a tax line on all items is the tax no group names, which core shares over the items
 * without a code. An item has one code, so it is ticked on at most one tax line.
 */

/** A group (`code`), or the tax on all other items (`code` null). */
export interface TaxLine {
  code: string | null;
  amount: number;
  /** As stored on a group ("23", "5.5"); null when not typed or on the all-items line. */
  rate: string | null;
}

/** Percent with 4 decimals, as `TaxRatePercent` allows. */
const RATE_DECIMALS = 4;
const RATE_MAX = 100 * 10 ** RATE_DECIMALS;

const minorOf = (text: string, currency: string) => optionalMinor(text, currency) ?? 0;
const groupsOf = (items: ItemsDraft): ItemTaxGroup[] => items.taxGroups ?? [];
const amountText = (amount: number, currency: string) =>
  amount === 0 ? '' : amountToInputText(amount, currency);

/** The tax no group names. */
export function untypedTax(items: ItemsDraft, currency: string): number {
  const named = groupsOf(items).reduce((sum, g) => sum + g.amount, 0);
  return Math.max(0, minorOf(items.tax, currency) - named);
}

/** Each group, then the all-items line when it has tax. */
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

/** The value of the items: what a percent of a fee, tip or discount is taken of. */
export function itemsValue(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + Math.max(0, minorOf(l.price, currency)), 0);
}

/**
 * "23" on 690 gives 159. With `included` the base already holds the tax: "20" on 1200 gives 200.
 * Null when the rate is not valid.
 */
export function amountAtRate(base: number, rate: string, included = false): number | null {
  const scaled = parseScaled(rate, RATE_DECIMALS, RATE_MAX);
  if (scaled === null) return null;
  const whole = 100 * 10 ** RATE_DECIMALS;
  return Math.round((base * scaled) / (included ? whole + scaled : whole));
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

/** A typed rate as stored ("23", "5.5"), or null when it is not a valid rate. */
export function cleanRate(text: string): string | null {
  const scaled = parseScaled(text, RATE_DECIMALS, RATE_MAX);
  return scaled === null ? null : (scaled / 10 ** RATE_DECIMALS).toString();
}

/** Writes the tax lines back: the groups, and `tax` as the sum of every line. */
function withTax(items: ItemsDraft, groups: ItemTaxGroup[], untyped: number, currency: string) {
  const total = groups.reduce((sum, g) => sum + g.amount, untyped);
  return { ...items, taxGroups: groups, tax: amountText(total, currency) };
}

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

export function canAddGroup(items: ItemsDraft): boolean {
  return groupsOf(items).length < MAX_RECEIPT_TAX_GROUPS;
}

/**
 * A new group with a free code (T1, T2, ...) of `amount`, on every item no other line holds, so
 * it is never on no item.
 */
function newGroup(items: ItemsDraft, amount: number) {
  const used = new Set(groupsOf(items).map((g) => g.code));
  let n = 1;
  while (used.has(`T${n}`)) n += 1;
  const code = `T${n}`;
  const lines = items.lines.map((l) => (l.taxCode === undefined ? { ...l, taxCode: code } : l));
  return { lines, groups: [...groupsOf(items), { code, amount }], code };
}

/** "Some items": the all-items tax becomes a group of its own. */
export function toSomeItems(
  items: ItemsDraft,
  currency: string,
): { items: ItemsDraft; code: string } {
  const made = newGroup(items, untypedTax(items, currency));
  return {
    items: withTax({ ...items, lines: made.lines }, made.groups, 0, currency),
    code: made.code,
  };
}

/** A tax line for some items, with no tax yet. */
export function addTaxGroup(items: ItemsDraft): { items: ItemsDraft; code: string } {
  const made = newGroup(items, 0);
  return { items: { ...items, lines: made.lines, taxGroups: made.groups }, code: made.code };
}

function withoutCode(line: ItemLineDraft): ItemLineDraft {
  const rest = { ...line };
  delete rest.taxCode;
  return rest;
}

/** The group `code` goes and its items lose the code; `untyped` is the tax on all items after. */
function dropGroup(items: ItemsDraft, code: string, untyped: number, currency: string) {
  const lines = items.lines.map((l) => (l.taxCode === code ? withoutCode(l) : l));
  const groups = groupsOf(items).filter((g) => g.code !== code);
  return withTax({ ...items, lines }, groups, untyped, currency);
}

/** "All items": the group's tax applies to all. */
export function toAllItems(items: ItemsDraft, code: string, currency: string): ItemsDraft {
  const group = groupsOf(items).find((g) => g.code === code);
  return dropGroup(items, code, untypedTax(items, currency) + (group?.amount ?? 0), currency);
}

/** Ticking an item takes it off any other tax line. */
export function tickItem(items: ItemsDraft, code: string, lineId: string, on: boolean) {
  return patchedLine(items, lineId, (l) => (on ? { ...l, taxCode: code } : withoutCode(l)));
}

export function removeTaxLine(items: ItemsDraft, code: string | null, currency: string) {
  if (code === null) return withTax(items, groupsOf(items), 0, currency);
  return dropGroup(items, code, untypedTax(items, currency), currency);
}

/** Drop the tax lines with no tax but `keep`. Run when a line closes. */
export function dropEmptyGroups(
  items: ItemsDraft,
  currency: string,
  keep: string | null = null,
): ItemsDraft {
  return groupsOf(items)
    .filter((g) => g.amount === 0 && g.code !== keep)
    .reduce((acc, g) => removeTaxLine(acc, g.code, currency), items);
}

/** The receipt-level amounts other than tax and fees. */
export type ExtraField = 'tip' | 'discount';

/** Empty or not valid is 0. */
export function extraAmount(items: ItemsDraft, field: ExtraField, currency: string): number {
  return minorOf(items[field], currency);
}

/** The fees that count (amount above 0), each with its amount. */
export function feeAmounts(
  items: ItemsDraft,
  currency: string,
): { fee: FeeDraft; amount: number }[] {
  return (items.fees ?? []).flatMap((fee) => {
    const amount = minorOf(fee.amount, currency);
    return amount > 0 ? [{ fee, amount }] : [];
  });
}

export function canAddFee(items: ItemsDraft, currency: string): boolean {
  return feeAmounts(items, currency).length < MAX_RECEIPT_FEES;
}

/** A new unnamed fee at the end, split by item value; empty fees go. Its ID opens its sheet. */
export function addFee(items: ItemsDraft, currency: string): { items: ItemsDraft; id: string } {
  const fee: FeeDraft = { id: newId(), name: '', amount: '', split: defaultServiceSplit() };
  const kept = feeAmounts(items, currency).map((f) => f.fee);
  return { items: { ...items, fees: [...kept, fee] }, id: fee.id };
}

export function setFee(items: ItemsDraft, id: string, patch: Partial<FeeDraft>): ItemsDraft {
  return {
    ...items,
    fees: (items.fees ?? []).map((fee) => (fee.id === id ? { ...fee, ...patch } : fee)),
  };
}

export function removeFee(items: ItemsDraft, id: string): ItemsDraft {
  return { ...items, fees: (items.fees ?? []).filter((fee) => fee.id !== id) };
}

/** Which charge row is open: `tax:all`, `tax:<code>`, `fee:<id>`, or an extra field. */
export type ExtraKey = `tax:${string}` | `fee:${string}` | ExtraField;

/** What "Add tax, tip or charge" can add: `service` adds a fee. */
export type ExtraKind = 'tax' | 'service' | ExtraField;

export const ALL_TAX: ExtraKey = 'tax:all';

export function feeKey(id: string): ExtraKey {
  return `fee:${id}`;
}

export function taxKey(code: string | null): ExtraKey {
  return code === null ? ALL_TAX : `tax:${code}`;
}

/** An item in its sheet (a new one held as `draft` until saved), or a charge row. */
export type ItemsOpen = { line: string; draft?: ItemLineDraft } | { extra: ExtraKey } | null;

/** What the prices typed so far add up to. */
export function pricesSum(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + (linePrice(l, currency) ?? 0), 0);
}

export function itemsAtLimit(items: ItemsDraft): boolean {
  return items.lines.length >= MAX_RECEIPT_ITEMS;
}

/** Extras with no amount go, and so do tax lines with no tax; `keep` is the row about to open. */
export function withoutEmptyExtras(
  items: ItemsDraft,
  currency: string,
  keep: ExtraKey | null,
): ItemsDraft {
  const keepCode = keep?.startsWith('tax:') === true ? keep.slice('tax:'.length) : null;
  let next = dropEmptyGroups(items, currency, keepCode);
  for (const field of ['tip', 'discount'] as const) {
    if (next[field] !== '' && extraAmount(next, field, currency) === 0) {
      next = { ...next, [field]: '' };
    }
  }
  const counted = new Set(feeAmounts(next, currency).map(({ fee }) => fee.id));
  const fees = (next.fees ?? []).filter((fee) => counted.has(fee.id) || feeKey(fee.id) === keep);
  return fees.length === (next.fees ?? []).length ? next : { ...next, fees };
}

/** The items tidied for what opens next: a tax line about to open keeps its group. */
export function tidiedFor(items: ItemsDraft, currency: string, next: ItemsOpen): ItemsDraft {
  return withoutEmptyExtras(items, currency, next !== null && 'extra' in next ? next.extra : null);
}

/** The row a pick from "Add tax, tip or charge" opens, and the items it opens on. */
export function pickedExtra(
  items: ItemsDraft,
  kind: ExtraKind,
  currency: string,
): { open: ExtraKey; items: ItemsDraft } {
  if (kind === 'service') {
    const made = addFee(items, currency);
    return { open: feeKey(made.id), items: made.items };
  }
  if (kind !== 'tax') return { open: kind, items };
  if (taxLines(items, currency).length === 0) return { open: ALL_TAX, items };
  const made = addTaxGroup(items);
  return { open: taxKey(made.code), items: made.items };
}

/** The items with one line changed: by a patch, or by a function of the line. */
export function patchedLine(
  items: ItemsDraft,
  id: string,
  patch: Partial<ItemLineDraft> | ((line: ItemLineDraft) => ItemLineDraft),
): ItemsDraft {
  const next = (l: ItemLineDraft) => (typeof patch === 'function' ? patch(l) : { ...l, ...patch });
  return { ...items, lines: items.lines.map((l) => (l.id === id ? next(l) : l)) };
}

/** The items with this one given to the person, or taken back from them. */
export function toggledItem(
  items: ItemsDraft,
  id: string,
  memberId: string,
  members: readonly MemberOption[],
): ItemsDraft {
  const order = members.map((m) => m.id);
  const line = items.lines.find((l) => l.id === id);
  return line === undefined ? items : patchedLine(items, id, toggleAssignee(line, memberId, order));
}

/** True when a wide window shows every member's toggle on each row. */
export function rowToggles(wide: boolean, members: readonly MemberOption[]): boolean {
  // Past 4 members the toggles would squeeze the item's name to a few letters: rows show avatars.
  return wide && members.length <= 4;
}

export function rowMark(
  id: string,
  openId: string | null,
  hoverId: string | null,
): 'open' | 'hover' | null {
  if (id === openId) return 'open';
  return id === hoverId ? 'hover' : null;
}

/** The tax line, the fee (by ID) or the field a charge sheet edits. */
export type ChargeOf = { tax: TaxLine } | { fee: string } | { field: ExtraField };

export interface ChargeRows {
  taxes: TaxLine[];
  fees: { fee: FeeDraft; amount: number }[];
  fields: ExtraField[];
  open: ChargeOf | null;
}

/** Tax lines, fees, discount, tip: shown when they have an amount or are open. */
export function chargeRows(items: ItemsDraft, currency: string, open: ExtraKey | null): ChargeRows {
  const taxes = taxLines(items, currency);
  if (open === ALL_TAX && !taxes.some((l) => l.code === null)) {
    taxes.push({ code: null, amount: 0, rate: null });
  }
  const amounts = new Map(feeAmounts(items, currency).map(({ fee, amount }) => [fee.id, amount]));
  const fees = (items.fees ?? [])
    .filter((fee) => amounts.has(fee.id) || feeKey(fee.id) === open)
    .map((fee) => ({ fee, amount: amounts.get(fee.id) ?? 0 }));
  const fields = (['discount', 'tip'] as const).filter(
    (f) => f === open || extraAmount(items, f, currency) > 0,
  );
  const tax = taxes.find((l) => taxKey(l.code) === open);
  const fee = fees.find((f) => feeKey(f.fee.id) === open);
  const field = fields.find((f) => f === open);
  const charge: ChargeOf | null =
    tax !== undefined
      ? { tax }
      : fee !== undefined
        ? { fee: fee.fee.id }
        : field === undefined
          ? null
          : { field };
  return { taxes, fees, fields, open: charge };
}

/*
 * Typing in a charge's sheet (boards ScanItemsChargeTax, ScanItemsChargeFee): the amount and its
 * rate fill each other in. Each step gives the text to show and, when it reads, the items.
 */

/**
 * A tax line keeps its amount text here, as a group's amount follows its items; a fee, tip or
 * discount types its amount straight into the draft. A typed rate leads: ticking an item works
 * the amount out again.
 */
export interface ChargeTyping {
  amount: string;
  rate: string;
  rateLeads: boolean;
}

export interface ChargeStep {
  typing: ChargeTyping;
  items: ItemsDraft | null;
}

export function startChargeTyping(
  charge: ChargeOf,
  items: ItemsDraft,
  currency: string,
): ChargeTyping {
  if ('tax' in charge) {
    const line = charge.tax;
    const base = taxBase(items, line.code, currency);
    return {
      amount: amountText(line.amount, currency),
      rate: line.rate ?? rateOf(base, line.amount, items.taxIncluded) ?? '',
      rateLeads: line.rate !== null,
    };
  }
  const amount =
    'field' in charge
      ? items[charge.field]
      : (items.fees?.find((f) => f.id === charge.fee)?.amount ?? '');
  const rate = rateOf(itemsValue(items, currency), optionalMinor(amount, currency) ?? 0) ?? '';
  return { amount: '', rate, rateLeads: false };
}

/** Only a group of some items keeps a rate. */
function storedRate(code: string | null, text: string): string | null {
  return code === null ? null : cleanRate(text);
}

export function typeTaxRate(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  text: string,
  currency: string,
): ChargeStep {
  const typed = { ...typing, rate: text, rateLeads: true };
  const amount = amountAtRate(taxBase(items, code, currency), text, items.taxIncluded);
  if (amount === null) return { typing: typed, items: null };
  return {
    typing: { ...typed, amount: amountText(amount, currency) },
    items: setTaxLine(items, code, amount, storedRate(code, text), currency),
  };
}

export function typeTaxAmount(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  text: string,
  currency: string,
): ChargeStep {
  const typed = { ...typing, amount: text, rateLeads: false };
  const amount = optionalMinor(text, currency);
  if (amount === null) return { typing: typed, items: null };
  const rate = rateOf(taxBase(items, code, currency), amount, items.taxIncluded) ?? '';
  return { typing: { ...typed, rate }, items: setTaxLine(items, code, amount, null, currency) };
}

/** Ticks an item on or off a group; a leading rate works the amount out again. */
export function tickTaxItem(
  typing: ChargeTyping,
  items: ItemsDraft,
  line: TaxLine & { code: string },
  tick: { lineId: string; on: boolean },
  currency: string,
): ChargeStep {
  const { code } = line;
  const next = tickItem(items, code, tick.lineId, tick.on);
  const base = taxBase(next, code, currency);
  const amount = typing.rateLeads ? amountAtRate(base, typing.rate, items.taxIncluded) : null;
  if (amount === null) {
    const rate = rateOf(base, line.amount, items.taxIncluded) ?? '';
    return { typing: { ...typing, rate }, items: next };
  }
  return {
    typing: { ...typing, amount: amountText(amount, currency) },
    items: setTaxLine(next, code, amount, storedRate(code, typing.rate), currency),
  };
}

/** "Already in the prices": the rate is worked out again from the amount typed. */
export function setTaxIncluded(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  included: boolean,
  currency: string,
): ChargeStep {
  const amount = optionalMinor(typing.amount, currency);
  const rate =
    amount === null
      ? typing.rate
      : (rateOf(taxBase(items, code, currency), amount, included) ?? '');
  return { typing: { ...typing, rate }, items: { ...items, taxIncluded: included } };
}

/** The rate for an amount typed, or null to leave the rate as it is. */
export function rateForAmount(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = optionalMinor(text, currency);
  if (amount === null) return null;
  return amount === 0 ? '' : (rateOf(itemsValue(items, currency), amount) ?? '');
}

/** The amount text for a rate typed, or null to leave the amount as it is. */
export function amountForRate(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = amountAtRate(itemsValue(items, currency), text);
  return amount === null ? null : amountText(amount, currency);
}
