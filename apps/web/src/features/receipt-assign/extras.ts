import { formatAmount, formatDeduction } from '../expenses/format';
import type { ItemInputs } from './model';

/** Names of the extra rows, from the strings of the screen that shows them. */
export interface ExtraLabels {
  discount: string;
  tax: string;
  taxIncluded: string;
  service: string;
  tip: string;
}

export interface ExtraRow {
  label: string;
  text: string;
}

/** Discount, tax, service charge, and tip of a receipt. Parts that are 0 are left out. */
export function extraRows(inputs: ItemInputs, currency: string, labels: ExtraLabels): ExtraRow[] {
  const rows: (ExtraRow | null)[] = [
    inputs.discount > 0
      ? { label: labels.discount, text: formatDeduction(inputs.discount, currency) }
      : null,
    inputs.tax > 0
      ? {
          label: inputs.tax_included ? labels.taxIncluded : labels.tax,
          text: formatAmount(inputs.tax, currency),
        }
      : null,
    (inputs.service ?? 0) > 0
      ? { label: labels.service, text: formatAmount(inputs.service ?? 0, currency) }
      : null,
    inputs.tip > 0 ? { label: labels.tip, text: formatAmount(inputs.tip, currency) } : null,
  ];
  return rows.filter((r): r is ExtraRow => r !== null);
}
