import { amountToInputText } from './format';
import { parseAmountText } from './money-input';
import type { ItemLineDraft } from './split-draft';

/*
 * The numbers of one receipt item in the item sheet (board ScanItemsSheet): quantity, the price
 * of one, the line total and its discount. The draft keeps the line total after the discount
 * (`price`) and the discount itself (`coupon`), as the schema does: the list price is
 * `price + coupon`. Each change here returns the fields to patch, so the line stays one record.
 */

export interface ItemNumbers {
  quantity: number;
  /** Price of one before the discount, or null while the total does not read. */
  each: number | null;
  /** Line total after the discount, or null while it does not read. */
  total: number | null;
  discount: number;
}

type Patch = Pick<ItemLineDraft, 'price'> & Partial<Pick<ItemLineDraft, 'quantity' | 'coupon'>>;

export const MAX_QUANTITY = 999;

export function itemNumbers(line: ItemLineDraft, currency: string): ItemNumbers {
  const quantity = line.quantity ?? 1;
  const discount = line.coupon ?? 0;
  const read = parseAmountText(line.price, currency, { allowZero: true, allowNegative: true });
  const total = read.ok ? read.amount : null;
  const each = total === null ? null : Math.round((total + discount) / quantity);
  return { quantity, each, total, discount };
}

/** An amount as the draft's price text; a minus line (a voucher) keeps its sign. */
function priceText(amount: number, currency: string): string {
  return `${amount < 0 ? '-' : ''}${amountToInputText(amount, currency)}`;
}

/** The total of `quantity` at `each`, less the discount, as the draft's price text. */
function priceOf(each: number, quantity: number, discount: number, currency: string): string {
  return priceText(each * quantity - discount, currency);
}

/** A new quantity keeps the price of one: the total follows. */
export function withQuantity(line: ItemLineDraft, quantity: number, currency: string): Patch {
  const n = itemNumbers(line, currency);
  const q = Math.min(MAX_QUANTITY, Math.max(1, Math.round(quantity)));
  const patch = { quantity: q === 1 ? undefined : q };
  if (n.each === null) return { price: line.price, ...patch };
  return { price: priceOf(n.each, q, n.discount, currency), ...patch };
}

/** A new price of one: the total follows. Null when the text is not an amount. */
export function withEach(line: ItemLineDraft, text: string, currency: string): Patch | null {
  const read = parseAmountText(text, currency, { allowZero: true });
  if (!read.ok) return null;
  const n = itemNumbers(line, currency);
  return { price: priceOf(read.amount, n.quantity, n.discount, currency) };
}

/** A new line total, after the discount. Null when the text is not an amount. */
export function withTotal(line: ItemLineDraft, text: string, currency: string): Patch | null {
  const read = parseAmountText(text, currency, { allowZero: true, allowNegative: true });
  if (!read.ok) return null;
  return { price: priceText(read.amount, currency) };
}

/** A new discount keeps the list price: the total follows. Empty text is no discount. */
export function withDiscount(line: ItemLineDraft, text: string, currency: string): Patch | null {
  const read = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  if (!read.ok) return null;
  const n = itemNumbers(line, currency);
  if (n.total === null) return null;
  const list = n.total + n.discount;
  if (read.amount > list) return null;
  return {
    price: amountToInputText(list - read.amount, currency),
    coupon: read.amount === 0 ? undefined : read.amount,
  };
}
