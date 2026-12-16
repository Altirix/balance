import type { ItemsGap } from '../../features/expenses/items-card';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';
import { AddRow } from '../../components/Card';

/** A line the readers saw but did not put on the list, offered with a +. */
export interface TotalSuggestion {
  key: string;
  name: string;
  /** Why it is offered: which reader found it, or that it was not read as an item. */
  note: string;
  onAdd: () => void;
}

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
  /** Lines the readers saw but did not put on the list (items short of the total only). */
  suggestions: readonly TotalSuggestion[];
  /** Quick add over the fixes: an unnamed item at the missing amount, opened to name it. */
  onAddItem: () => void;
  /** An item is open beside it (desktop): only the first line shows until it is clicked. */
  folded?: boolean;
}

/**
 * The red total card of a scan, in the footer over "Use these items" (board ScanItemsFlags): the
 * items do not add up to the printed total. Add rows (each with a +) offer the lines the readers saw
 * but did not list, an item at the missing amount, and an adjustment line; the last fix trusts the
 * items. It folds to its first line while an item is open.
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
      {props.suggestions.map((x) => (
        <AddRow
          key={x.key}
          label={
            <span className="total-check__add">
              {x.name}
              <small>{x.note}</small>
            </span>
          }
          onClick={x.onAdd}
        />
      ))}
      {gap.kind === 'left' ? <AddRow label={s.addItem(diff)} onClick={props.onAddItem} /> : null}
      <AddRow label={s.addLine(diff)} onClick={props.onAddLine} />
      <button type="button" className="total-check__fix" onClick={props.onUseSum}>
        {s.useSum}
      </button>
    </details>
  );
}
