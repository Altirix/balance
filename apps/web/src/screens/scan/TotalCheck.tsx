import { parseAmountText } from '@balance/core';
import type { ReactNode } from 'react';
import { type ItemsGap } from '../../features/expenses/split';
import {
  addDifferenceLine,
  itemsSumAsAmount,
  printedTotalGap,
  type ScanHandOff,
} from '../../features/scan/hand-off';
import { addGhost, flagsOfLine, type ScanFlags } from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import type { ScanFlowState } from './scan-screen';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';
import { AddRow } from '../../components/Card';
import '../../styles/total-check.css';

interface TotalSuggestion {
  key: string;
  name: string;
  /** Which reader found it, or that it was not read as an item. */
  note: string;
  onAdd: () => void;
}

interface TotalCheckProps {
  gap: ItemsGap;
  items: number;
  printed: number | null;
  /** A line is flagged as the likely wrong one: the card points to it. */
  suspect: boolean;
  currency: string;
  onAddLine: () => void;
  onUseSum: () => void;
  suggestions: readonly TotalSuggestion[];
  /** An unnamed item at the missing amount, opened to name it. */
  onAddItem: () => void;
  /** An item is open beside it (desktop): only the first line shows until it is clicked. */
  folded?: boolean;
}

/**
 * The red total card over "Use these items" (board ScanItemsFlags) when the items miss the
 * printed total: lines the readers saw but did not list, an item at the gap, an adjustment line,
 * and the last fix trusts the items.
 */
export function TotalCheck(props: TotalCheckProps) {
  const { gap, currency } = props;
  if (gap.kind === 'even' || props.printed === null) return null;
  const s = t.scan.scanned.totalCheck;
  const money = (amount: number) => formatAmount(amount, currency);
  const diff = money(gap.gap);
  return (
    <details className="total-check" open={!props.folded} key={String(props.folded)}>
      <summary className="text-meta total-check__head">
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
              <small className="split-line__sub">{x.note}</small>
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

export function totalCheckOf(p: {
  form: ScanHandOff;
  receiptTotal: number | null;
  session: ScanFlowState['session'];
  fold: boolean;
  setOpenId: (id: string) => void;
  flags: ScanFlags;
  review: ReviewState;
}): ReactNode {
  const { form, receiptTotal, session } = p;
  const gap = printedTotalGap(form, receiptTotal);
  if (gap.kind === 'even' || receiptTotal === null) return undefined;
  const addOpen = (name: string) => {
    let id: string | undefined;
    session.editForm((f) => {
      const next = addDifferenceLine(f, receiptTotal, name);
      id = next.draft.split.items.lines.at(-1)?.id;
      return next;
    });
    if (id !== undefined) p.setOpenId(id);
  };
  return (
    <TotalCheck
      gap={gap}
      items={receiptTotal}
      printed={form.printedTotal}
      suspect={form.draft.split.items.lines.some((l) =>
        flagsOfLine(p.flags, l).some((f) => f.reason === 'total'),
      )}
      currency={form.currency}
      suggestions={gap.kind === 'left' ? suggestionsOf(p, gap.gap, addOpen) : []}
      onAddItem={() => addOpen('')}
      folded={p.fold}
      onAddLine={() =>
        session.editForm((f) => addDifferenceLine(f, receiptTotal, t.scan.review.adjustmentName))
      }
      onUseSum={() => session.editForm((f) => itemsSumAsAmount(f, receiptTotal))}
    />
  );
}

/**
 * At most three: lines only one reader found, up to the missing amount, and lines that looked like
 * items but did not read as one (added at the missing amount, opened to check).
 */
function suggestionsOf(
  p: {
    form: ScanHandOff;
    session: ScanFlowState['session'];
    flags: ScanFlags;
    review: ReviewState;
  },
  gap: number,
  addOpen: (name: string) => void,
): TotalSuggestion[] {
  const { form, session } = p;
  const s = t.scan.scanned;
  const found = p.flags.ghosts.flatMap((g) => {
    const price = parseAmountText(g.value.price, form.currency);
    if (!price.ok || price.amount > gap) return [];
    return [
      {
        key: g.rowId,
        name: `${g.value.name} ${formatAmount(price.amount, form.currency)}`,
        note: g.reader === 'server' ? s.flags.onlyServer : s.flags.onlyDevice,
        onAdd: () => session.editForm((f) => addGhost(f, g, session.names())),
      },
    ];
  });
  // A line one reader found is the same line the other saw but could not read: offer it once.
  const seen = (text: string) =>
    p.flags.ghosts.some((g) => text.toLowerCase().includes(g.value.name.toLowerCase()));
  const unread = p.review.unreadLines
    .filter((text) => !seen(text))
    .map((text, i) => ({
      key: `unread${i}`,
      name: text,
      note: s.totalCheck.unread,
      onAdd: () => addOpen(text),
    }));
  return [...found, ...unread].slice(0, 3);
}
