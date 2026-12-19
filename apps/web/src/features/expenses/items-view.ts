import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import {
  addFee,
  addTaxGroup,
  dropEmptyGroups,
  extraAmount,
  feeAmounts,
  taxLines,
  type ExtraField,
  type TaxLine,
} from './item-extras';
import { toggleAssignee } from './item-people';
import type { MemberOption } from './members';
import { parseAmountText } from './money-input';
import type { FeeDraft, ItemLineDraft, ItemsDraft } from './split-draft';

/*
 * The rules of Assign items (boards ScanManual, ScanManualExtras): which row is open, what closing
 * one drops, a tap that gives an item to a person, and the tax, fee, discount and tip rows shown
 * under the items.
 */

/** Which charge row is open: `tax:all`, `tax:<code>`, `fee:<id>`, or an extra field. */
export type ExtraKey = `tax:${string}` | `fee:${string}` | ExtraField;

/** What "Add tax, tip or charge" can add: `service` adds a fee. */
export type ExtraKind = 'tax' | 'service' | ExtraField;

export function feeKey(id: string): ExtraKey {
  return `fee:${id}`;
}

export const ALL_TAX: ExtraKey = 'tax:all';

export function taxKey(code: string | null): ExtraKey {
  return code === null ? ALL_TAX : `tax:${code}`;
}

/**
 * What is open: an item in its sheet, or a tax, tip, charge or discount row. A new item from
 * "Add item" is held here as `draft` and joins the list only once saved.
 */
export type ItemsOpen = { line: string; draft?: ItemLineDraft } | { extra: ExtraKey } | null;

/** The price of a line in minor units, or null while it cannot be read. */
export function linePrice(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

/** What the prices typed so far add up to. */
export function pricesSum(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + (linePrice(l, currency) ?? 0), 0);
}

/** True once the receipt has as many items as it can hold. */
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
  const keep = next !== null && 'extra' in next ? next.extra : null;
  return withoutEmptyExtras(items, currency, keep);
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

/** The items with a change to one line. */
export function patchedLine(
  items: ItemsDraft,
  id: string,
  patch: Partial<ItemLineDraft>,
): ItemsDraft {
  return { ...items, lines: items.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) };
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

/**
 * Past this many members the row toggles, beside the tick and Edit, would squeeze the item's name
 * to a few letters: rows show avatars.
 */
const ROW_PEOPLE = 4;

/** True when a wide window shows every member's toggle on each row. */
export function rowToggles(wide: boolean, members: readonly MemberOption[]): boolean {
  return wide && members.length <= ROW_PEOPLE;
}

/** How a row shows on a wide window: open beside the list, or under the pointer. */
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

/** The charge rows under the items, and the one open in its sheet. */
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
  return { taxes, fees, fields, open: openCharge(taxes, fees, fields, open) };
}

function openCharge(
  taxes: readonly TaxLine[],
  fees: ChargeRows['fees'],
  fields: readonly ExtraField[],
  open: ExtraKey | null,
): ChargeOf | null {
  const tax = taxes.find((l) => taxKey(l.code) === open);
  if (tax !== undefined) return { tax };
  const fee = fees.find((f) => feeKey(f.fee.id) === open);
  if (fee !== undefined) return { fee: fee.fee.id };
  const field = fields.find((f) => f === open);
  return field === undefined ? null : { field };
}
