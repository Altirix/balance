import { Card, OpenRow, Rows } from '../../components/Card';
import type { ItemsGap } from '../../features/expenses/items-card';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';

interface TotalCheckProps {
  /** The items against the printed total; nothing shows while they match. */
  gap: ItemsGap;
  currency: string;
  onAddLine: () => void;
  onUseSum: () => void;
}

/**
 * The red total card of a scan (board ScanItemsFlags): the items do not add up to the printed
 * total. One fix adds a line for the difference, the other trusts the items.
 */
export function TotalCheck({ gap, currency, onAddLine, onUseSum }: TotalCheckProps) {
  if (gap.kind === 'even') return null;
  const r = t.scan.review;
  const diff = formatAmount(gap.gap, currency);
  return (
    <Card id="scanned-total" title={r.total} className="scanned__total">
      <p role="status" className="scanned__total-text">
        {gap.kind === 'left' ? r.mismatchHigher(diff) : r.mismatchLower(diff)}
      </p>
      <Rows>
        <OpenRow label={r.fixAdjustment} sub={r.fixAdjustmentHint} onClick={onAddLine} />
        <OpenRow label={r.fixUseSum} sub={r.fixUseSumHint} onClick={onUseSum} />
      </Rows>
    </Card>
  );
}
