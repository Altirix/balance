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
  /** Quick adds over the fixes: lines a reader found at the missing amount, else a new item. */
  adds: readonly { label: string; onAdd: () => void }[];
  /** An item is open beside it (desktop): only the first line shows until it is clicked. */
  folded?: boolean;
}

/**
 * The red total card of a scan, in the footer over "Use these items" (board ScanItemsFlags): the
 * items do not add up to the printed total. Quick adds put in what is missing, one fix adds a line
 * for the difference, the other trusts the items. It folds to its first line while an item is open.
 */
export function TotalCheck(props: TotalCheckProps) {
  const { gap, currency } = props;
  if (gap.kind === 'even' || props.printed === null) return null;
  const s = t.scan.scanned.totalCheck;
  const money = (amount: number) => formatAmount(amount, currency);
  const diff = money(gap.gap);
  return (
    <details className="total-check" open={!props.folded} key={String(props.folded)}>
      <summary className="total-check__head">
        {s.head(money(props.items), money(props.printed))}
      </summary>
      <p role="status" className="total-check__text">
        {gap.kind === 'left' ? s.less(diff) : s.more(diff)}
        {props.suspect ? ` ${s.suspect}` : ''}
      </p>
      {props.adds.map((a) => (
        <button key={a.label} type="button" className="total-check__fix" onClick={a.onAdd}>
          {a.label}
        </button>
      ))}
      <button type="button" className="total-check__fix" onClick={props.onAddLine}>
        {s.addLine(diff)}
      </button>
      <button type="button" className="total-check__fix" onClick={props.onUseSum}>
        {s.useSum}
      </button>
    </details>
  );
}
