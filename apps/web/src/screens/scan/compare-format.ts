import type { CompareTotalsField } from '@balance/receipt-reader';
import type { ScanDraft } from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';

/** One part of the totals block of a draft as text, for the side by side of the totals. */
export function totalsValue(draft: ScanDraft, field: CompareTotalsField): string {
  const c = t.scan.compare;
  const money = (n: number | null | undefined) =>
    n === null || n === undefined ? t.common.none : formatAmount(n, draft.currency);
  switch (field) {
    case 'currency':
      return draft.currency;
    case 'tax':
      return money(draft.tax_minor);
    case 'tax_included':
      return draft.tax_included === true ? c.yes : c.no;
    case 'service':
      return money(draft.service_minor ?? 0);
    case 'tip':
      return money(draft.tip_minor);
    case 'discount':
      return money(draft.discount_minor);
    case 'total':
      return money(draft.total_minor);
    case 'item_count':
      return draft.item_count === undefined ? t.common.none : String(draft.item_count);
    case 'savings':
      return draft.savings_minor === undefined ? t.common.none : money(draft.savings_minor);
    case 'tax_groups': {
      const groups = draft.tax_groups ?? [];
      if (groups.length === 0) return t.common.none;
      return groups
        .map((g) => {
          const rate = g.rate === undefined ? '' : ` ${g.rate}%`;
          const tax =
            g.tax_minor === undefined ? '' : ` ${formatAmount(g.tax_minor, draft.currency)}`;
          return `${g.code}${rate}${tax}`;
        })
        .join(', ');
    }
  }
}
