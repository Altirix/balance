import { amountToInputText } from './format';
import {
  amountAtRate,
  cleanRate,
  rateOf,
  setTaxLine,
  taxBase,
  tickItem,
  type TaxLine,
} from './item-extras';
import type { ChargeOf } from './items-view';
import { parseAmountText } from './money-input';
import type { ItemsDraft } from './split-draft';

/*
 * Typing in a charge's sheet (boards ScanItemsChargeTax, ScanItemsChargeFee): the amount and its
 * rate fill each other in. Each step gives the text to show and, when it can be read, the items
 * to keep.
 */

/** A charge's amount in minor units: empty is zero; null while it cannot be read. */
export function chargeMinor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}

/** The value of the items: what a percent of the service charge is taken of. */
export function itemsValue(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + Math.max(0, chargeMinor(l.price, currency) ?? 0), 0);
}

function amountText(amount: number, currency: string): string {
  return amount === 0 ? '' : amountToInputText(amount, currency);
}

/**
 * The text typed in a charge's sheet. A tax line keeps its amount text here, as a group's amount
 * follows its items; a fee, tip or discount types its amount straight into the draft. The rate
 * leads once typed: ticking an item works the amount out again.
 */
export interface ChargeTyping {
  amount: string;
  rate: string;
  rateLeads: boolean;
}

/** A step of typing: the text to show, and the items when they changed. */
export interface ChargeStep {
  typing: ChargeTyping;
  items: ItemsDraft | null;
}

/** The text a charge's sheet opens with. */
export function startChargeTyping(
  charge: ChargeOf,
  items: ItemsDraft,
  currency: string,
): ChargeTyping {
  if ('tax' in charge) return startTaxTyping(items, charge.tax, currency);
  const amount =
    'field' in charge
      ? items[charge.field]
      : (items.fees?.find((f) => f.id === charge.fee)?.amount ?? '');
  return { amount: '', rate: startValueRate(items, currency, amount), rateLeads: false };
}

function startTaxTyping(items: ItemsDraft, line: TaxLine, currency: string): ChargeTyping {
  const base = taxBase(items, line.code, currency);
  return {
    amount: amountText(line.amount, currency),
    rate: line.rate ?? rateOf(base, line.amount, items.taxIncluded) ?? '',
    rateLeads: line.rate !== null,
  };
}

/** The rate kept on the line: only a group of some items keeps one. */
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
  const amount = chargeMinor(text, currency);
  if (amount === null) return { typing: typed, items: null };
  const rate = rateOf(taxBase(items, code, currency), amount, items.taxIncluded) ?? '';
  return {
    typing: { ...typed, rate },
    items: setTaxLine(items, code, amount, null, currency),
  };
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
  const amount = chargeMinor(typing.amount, currency);
  const rate =
    amount === null
      ? typing.rate
      : (rateOf(taxBase(items, code, currency), amount, included) ?? '');
  return { typing: { ...typing, rate }, items: { ...items, taxIncluded: included } };
}

/** The rate first shown for a fee, tip or discount: its share of the items' value. */
function startValueRate(items: ItemsDraft, currency: string, amount: string): string {
  return rateOf(itemsValue(items, currency), chargeMinor(amount, currency) ?? 0) ?? '';
}

/** The rate for an amount typed, or null to leave the rate as it is. */
export function rateForAmount(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = chargeMinor(text, currency);
  if (amount === null) return null;
  return amount === 0 ? '' : (rateOf(itemsValue(items, currency), amount) ?? '');
}

/** The amount text for a rate typed, or null to leave the amount as it is. */
export function amountForRate(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = amountAtRate(itemsValue(items, currency), text);
  return amount === null ? null : amountText(amount, currency);
}
