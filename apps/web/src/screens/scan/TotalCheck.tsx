import type { ItemsGap } from '../../features/expenses/items-card';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';

interface TotalCheckProps {
  /** The items against the printed total; nothing shows while they match. */
  gap: ItemsGap;
  /** What the items add up to, and the printed total, for the card's first line. */
  items: number;
  printed: number | null;
  /** A line is flagged as the likely wrong one: the card points to it. */
  suspect: boolean;
  currency: string;
  onAddLine: () => void;
  onUseSum: () => void;
}

/**
 * The red total card of a scan, in the footer over "Use these items" (board ScanItemsFlags): the
 * items do not add up to the printed total. One fix adds a line for the difference, the other
 * trusts the items.
 */
export function TotalCheck(props: TotalCheckProps) {
  const { gap, currency } = props;
  if (gap.kind === 'even' || props.printed === null) return null;
  const s = t.scan.scanned.totalCheck;
  const money = (amount: number) => formatAmount(amount, currency);
  const diff = money(gap.gap);
  return (
    <div className="total-check">
      <p className="total-check__head">{s.head(money(props.items), money(props.printed))}</p>
      <p role="status" className="total-check__text">
        {gap.kind === 'left' ? s.less(diff) : s.more(diff)}
        {props.suspect ? ` ${s.suspect}` : ''}
      </p>
      <button type="button" className="total-check__fix" onClick={props.onAddLine}>
        {s.addLine(diff)}
      </button>
      <button type="button" className="total-check__fix" onClick={props.onUseSum}>
        {s.useSum}
      </button>
    </div>
  );
}
