import { receiptFees } from '@balance/core';
import { formatAmount } from '../../components/money';
import type { ItemInputs } from './model';

export interface ExtraLabels {
  discount: string;
  tax: string;
  taxIncluded: string;
  service: string;
  tip: string;
}

export interface ExtraRow {
  key: string;
  label: string;
  text: string;
}

/** Discount, tax, fees and tip; parts that are 0 are left out. */
export function extraRows(inputs: ItemInputs, currency: string, labels: ExtraLabels): ExtraRow[] {
  const rows: (ExtraRow | null)[] = [
    inputs.discount > 0
      ? {
          key: 'discount',
          label: labels.discount,
          text: `-${formatAmount(inputs.discount, currency)}`,
        }
      : null,
    inputs.tax > 0
      ? {
          key: 'tax',
          label: inputs.tax_included ? labels.taxIncluded : labels.tax,
          text: formatAmount(inputs.tax, currency),
        }
      : null,
    ...receiptFees(inputs).map((fee, place) => ({
      key: `fee-${place}`,
      label: fee.name ?? labels.service,
      text: formatAmount(fee.amount, currency),
    })),
    inputs.tip > 0
      ? { key: 'tip', label: labels.tip, text: formatAmount(inputs.tip, currency) }
      : null,
  ];
  return rows.filter((r): r is ExtraRow => r !== null);
}
