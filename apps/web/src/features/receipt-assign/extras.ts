import { receiptFees } from '@balance/core';
import type { ItemFee } from '@balance/schema';
import { formatAmount, formatDeduction } from '../expenses/format';
import type { ItemInputs } from './model';

/** One tax group of the receipt, as the core view gives it. */
export interface ExtraTaxGroup {
  code: string;
  rate: string | null;
  tax: number;
}

/** Names of the extra rows, from the strings of the screen that shows them. */
export interface ExtraLabels {
  discount: string;
  tax: string;
  taxIncluded: string;
  /** Row of one tax group: "Tax A, 20%". */
  taxGroup?: (code: string, rate: string | null, included: boolean) => string;
  /** The tax that no group holds. */
  taxUntyped?: string;
  /** The row of a fee with no name. */
  service: string;
  tip: string;
}

export interface ExtraRow {
  /** Names the row among the others: its part of the receipt. */
  key: string;
  label: string;
  text: string;
}

/**
 * Tax rows of a receipt. With tax groups, one row for each group (code, rate, amount), and one
 * more for tax that no group holds. Without groups, the one tax line of the receipt.
 */
function taxRows(
  inputs: ItemInputs,
  currency: string,
  labels: ExtraLabels,
  groups: readonly ExtraTaxGroup[],
): ExtraRow[] {
  if (inputs.tax <= 0) return [];
  const { taxGroup, taxUntyped } = labels;
  if (groups.length === 0 || taxGroup === undefined || taxUntyped === undefined) {
    return [
      {
        key: 'tax',
        label: inputs.tax_included ? labels.taxIncluded : labels.tax,
        text: formatAmount(inputs.tax, currency),
      },
    ];
  }
  const rows = groups.map((g) => ({
    key: `tax-${g.code}-${g.rate ?? ''}`,
    label: taxGroup(g.code, g.rate, inputs.tax_included),
    text: formatAmount(g.tax, currency),
  }));
  const rest = inputs.tax - groups.reduce((sum, g) => sum + g.tax, 0);
  if (rest > 0)
    rows.push({ key: 'tax-rest', label: taxUntyped, text: formatAmount(rest, currency) });
  return rows;
}

/**
 * Discount, tax, fees, and tip of a receipt. Parts that are 0 are left out. `groups` are the tax
 * groups of the core view: when there are some, the tax shows one row for each. Each fee has a
 * row, named by `feeLabel` (by default its name, else the plain service row name).
 */
export function extraRows(
  inputs: ItemInputs,
  currency: string,
  labels: ExtraLabels,
  groups: readonly ExtraTaxGroup[] = [],
  feeLabel: (fee: ItemFee) => string = (fee) => fee.name ?? labels.service,
): ExtraRow[] {
  const rows: (ExtraRow | null)[] = [
    inputs.discount > 0
      ? {
          key: 'discount',
          label: labels.discount,
          text: formatDeduction(inputs.discount, currency),
        }
      : null,
    ...taxRows(inputs, currency, labels, groups),
    // A fee has no ID: its place in the receipt's list of fees names it.
    ...receiptFees(inputs).map((fee, place) => ({
      key: `fee-${place}`,
      label: feeLabel(fee),
      text: formatAmount(fee.amount, currency),
    })),
    inputs.tip > 0
      ? { key: 'tip', label: labels.tip, text: formatAmount(inputs.tip, currency) }
      : null,
  ];
  return rows.filter((r): r is ExtraRow => r !== null);
}

/** Names of the service row under each rule of the service split (04 Algorithms 3.16). */
export interface ServiceRowLabels {
  rowEqual: string;
  rowMember: (name: string) => string;
}

/**
 * The name of a fee row: its name, else `plain` in proportion, else a name that says the rule.
 * Also tells whether the rule is not the default, so the screen can say that only the other
 * extras follow the items.
 */
export function serviceRow(
  fee: Pick<ItemFee, 'name' | 'split'>,
  plain: string,
  labels: ServiceRowLabels,
  nameOf: (memberId: string) => string,
): { label: string; ownRule: boolean } {
  const rule = fee.split;
  if (rule.mode === 'equal') return { label: fee.name ?? labels.rowEqual, ownRule: true };
  if (rule.mode === 'member')
    return { label: fee.name ?? labels.rowMember(nameOf(rule.member_id)), ownRule: true };
  return { label: fee.name ?? plain, ownRule: false };
}
