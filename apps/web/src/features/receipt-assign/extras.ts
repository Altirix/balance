import { receiptFees } from '@balance/core';
import type { ItemFee } from '@balance/schema';
import { formatAmount } from '../../components/money';
import type { ItemInputs } from './model';

export interface ExtraTaxGroup {
  code: string;
  rate: string | null;
  tax: number;
}

export interface ExtraLabels {
  discount: string;
  tax: string;
  taxIncluded: string;
  taxGroup?: (code: string, rate: string | null, included: boolean) => string;
  taxUntyped?: string;
  service: string;
  tip: string;
}

export interface ExtraRow {
  key: string;
  label: string;
  text: string;
}

/** One row per tax group and one for tax no group holds; else the one tax line. */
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

/** Discount, tax, fees and tip; parts that are 0 are left out. */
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
          text: `-${formatAmount(inputs.discount, currency)}`,
        }
      : null,
    ...taxRows(inputs, currency, labels, groups),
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

/** 04 Algorithms 3.16. */
export interface ServiceRowLabels {
  rowEqual: string;
  rowMember: (name: string) => string;
}

/** Its name, else one that says the rule; `ownRule` when not the default (in proportion). */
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
