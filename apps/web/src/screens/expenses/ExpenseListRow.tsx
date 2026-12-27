import { memo } from 'react';
import { Link } from '../../app/router';
import { ChildLink } from '../../components/ChildLink';
import { CategoryTile, PaymentTile } from '../../components/CategoryTile';
import { CommentIcon, RepeatIcon, SendIcon } from '../../components/icons';
import { assignPath } from '../../features/receipt-assign/constants';
import { PAYMENT_FROM_EXPENSES } from '../../app/panels';
import { useWide } from '../../features/layout/wide';
import { formatAmount, formatWithBase, sharesSymbol } from '../../components/money';
import { type ExpenseRow, findState, type PaymentRow } from '../../features/expenses/list';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import '../../styles/reach-row.css';

/*
 * One row of the Expenses list (boards Expenses and ExpensesRowStates, gaps 61 to 66): the category
 * tile, the title with grey marks for recurring, waiting to send and
 * comments, one mono line of who paid and
 * your part, and the amount with the group amount or the refund state under it.
 */

/** An amount as the boards draw it: a real minus sign (U+2212) for money back. */
function shown(amount: number, currency: string, options?: { withCode?: boolean }): string {
  return formatAmount(amount, currency, options).replace(/^-/, '\u2212');
}

/** "Marta paid", "Marta +1 paid"; for a refund, "To Ines". */
function rowPaid(row: ExpenseRow): string {
  const s = t.expenses.list;
  const first = row.payerNames[0] ?? '';
  const others = Math.max(0, row.payerNames.length - 1);
  return row.refund ? s.rowTo(first, others) : s.rowPaid(first, others);
}

/** Your part: lines to assign, your lines of an item split, your share, or not in the split. */
function rowPart(row: ExpenseRow): string {
  const s = t.expenses.list;
  if (row.openReceipt && row.items !== null) return s.rowToAssign(row.items.unassigned);
  if (row.items !== null && !row.refund) return s.rowItemsYours(row.items.mine, row.items.total);
  if (row.yourShare === null) return s.rowNotInSplit;
  return s.rowShare(shown(row.yourShare, row.currency));
}

/** The row's second line (board ExpensesRowStates); an estimate asks for the real bill. */
function rowMeta(row: ExpenseRow): string {
  if (row.estimate) return t.expenses.list.rowEstimate;
  return `${rowPaid(row)} · ${rowPart(row)}`;
}

function rowTitle(row: ExpenseRow): string {
  return row.refund ? t.expenses.list.rowRefundTitle(row.title) : row.title;
}

/** The link's label: the title, amount, who paid and date, then each mark in words. */
function rowLabel(row: ExpenseRow, today: string): string {
  const both = formatWithBase(row.amount, row.currency, row.baseAmount, row.baseCurrency);
  return [
    t.expenses.list.rowLabel(rowTitle(row), both, rowPaid(row), formatShortDate(row.date, today)),
    row.openReceipt ? t.receipt.openBadge : null,
    row.refunded === 'full' ? t.common.refunded : null,
    row.refunded === 'partial' ? t.refunds.tagPartial : null,
    row.recurringBillId !== null ? t.recurring.mark : null,
    row.estimate ? t.expenses.list.rowEstimate : null,
    row.provisional ? t.common.provisionalRate : null,
    row.comments > 0 ? t.expenses.comments.count(row.comments) : null,
    row.pending ? t.expenses.common.pendingBadge : null,
  ]
    .filter((x) => x !== null)
    .join(', ');
}

/** `open`: the row is open in the panel beside the list (screens/expenses/found-row.ts). */
interface RowProps {
  today: string;
  /** The words of the search that a receipt line may have met: the row opens at that line. */
  find?: string;
  open?: boolean;
}

/**
 * Memoized, as is `PaymentListRow`: a row object stays the same while its entry does, so a key
 * press in the search or a page of "Show more" does not draw the rows already shown again.
 */
export const ExpenseListRow = memo(function ExpenseListRow({
  row,
  today,
  find = '',
  open,
}: RowProps & { row: ExpenseRow }) {
  return (
    <Link
      className="reach-row expense-row"
      aria-current={open === true ? 'true' : undefined}
      to={row.openReceipt ? assignPath(row.id) : `/expenses/${row.id}`}
      state={findState(find)}
      aria-label={rowLabel(row, today)}
    >
      <CategoryTile visual={row.tile} />
      <span className="expense-row__main" aria-hidden="true">
        <span className="expense-row__head">
          <span className="expense-row__title">{rowTitle(row)}</span>
          {row.recurringBillId !== null ? <RepeatIcon className="icon expense-row__mark" /> : null}
          {row.pending ? <SendIcon className="icon expense-row__mark" /> : null}
          {row.comments > 0 ? (
            <span className="text-meta expense-row__comments">
              <CommentIcon className="icon expense-row__mark" />
              {row.comments}
            </span>
          ) : null}
        </span>
        <span className="text-meta expense-row__meta" data-assign={row.openReceipt || row.estimate}>
          {rowMeta(row)}
        </span>
      </span>
      <RowMoney row={row} />
    </Link>
  );
});

/** The amount as entered; under it the group amount (≈ when provisional) or the refund state. */
function RowMoney({
  row,
}: {
  row: Pick<ExpenseRow, 'amount' | 'currency' | 'baseAmount' | 'baseCurrency' | 'provisional'> & {
    refunded?: ExpenseRow['refunded'];
    estimate?: ExpenseRow['estimate'];
  };
}) {
  const s = t.expenses.list;
  const foreign = row.currency !== row.baseCurrency;
  const base = shown(row.baseAmount, row.baseCurrency, {
    withCode: sharesSymbol(row.currency, row.baseCurrency),
  });
  return (
    <span className="expense-row__money" aria-hidden="true">
      <span className="text-amount expense-row__amount">
        {row.estimate
          ? s.rowApprox(shown(row.amount, row.currency))
          : shown(row.amount, row.currency)}
      </span>
      {row.estimate ? <span className="text-fine">{s.rowEstimateUnder}</span> : null}
      {foreign ? (
        <span className="text-fine">{row.provisional ? s.rowApprox(base) : base}</span>
      ) : null}
      {row.refunded ? (
        <span className="text-fine">
          {row.refunded === 'full' ? s.rowRefunded : s.rowPartRefunded}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A payment in the Expenses list (16 Dec pick B): the shared row mirrored, so the money visibly
 * flows the other way. Amount on the left, the names and "Payment" line right-aligned, and a
 * back-arrow tile on the right. It opens the payment on Balances, whose Back returns here, or on a
 * wide window in the side panel beside the list.
 */
export const PaymentListRow = memo(function PaymentListRow({
  row,
  today,
  open,
}: RowProps & { row: PaymentRow }) {
  const s = t.expenses.list;
  // A wide window opens it in the side panel beside the list, like an expense.
  const wide = useWide();
  const both = formatWithBase(row.amount, row.currency, row.baseAmount, row.baseCurrency);
  // The ≈ and the waiting mark show on the row; the name says who paid whom, how much, when.
  const label = `${t.balances.paymentLine(row.fromName, row.toName, both)}, ${formatShortDate(row.date, today)}`;
  return (
    <ChildLink
      className="reach-row expense-row expense-row--payment"
      aria-current={open === true ? 'true' : undefined}
      to={wide ? paymentPath(row.id) : `/group?payment=${encodeURIComponent(row.id)}`}
      aria-label={label}
    >
      <PaymentTile />
      <span className="expense-row__main" aria-hidden="true">
        <span className="expense-row__head">
          {row.pending ? <SendIcon className="icon expense-row__mark" /> : null}
          <span className="expense-row__title">{s.paymentTitle(row.fromName, row.toName)}</span>
        </span>
        <span className="text-meta expense-row__meta">
          {s.paymentMeta[row.yourSide ?? 'other']}
        </span>
      </span>
      <RowMoney row={row} />
    </ChildLink>
  );
});

function paymentPath(id: string): string {
  return PAYMENT_FROM_EXPENSES.replace(':paymentId', encodeURIComponent(id));
}
