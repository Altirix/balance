import { Link } from 'react-router-dom';
import { isOpenReceipt, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import { formatAmount, formatDeduction } from '../../features/expenses/format';
import { initialOf, memberName } from '../../features/expenses/members';
import { extraRows } from '../../features/receipt-assign/extras';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  readReceipt,
  receiptLines,
  receiptStatus,
  safeAssignView,
  whoText,
} from '../../features/receipt-assign/model';
import { Avatar } from '../expenses/fields';

/**
 * Receipt part of the expense detail: who had what, the extras, the state of the receipt,
 * what each member owes so far while it is open, and the Assign items button. It renders nothing
 * for an expense that does not use the item split.
 */
export function ReceiptSummary(props: { state: ProjectionState; record: ExpenseRecord }) {
  const { state, record } = props;
  const source = readReceipt(state, record.id);
  if (source.kind !== 'ready') return null;
  const d = t.receipt.detail;
  const { inputs } = source;
  const { currency } = record.data;
  const lines = receiptLines(state, record, inputs);
  const open = isOpenReceipt(record.data.split);
  const memberIds = [...new Set(record.data.shares.map((s) => s.member_id))];
  const view = safeAssignView(inputs, memberIds);
  const status = view === null ? null : receiptStatus(view);
  const money = (n: number) => formatAmount(n, currency);
  const extras = extraRows(inputs, currency, d);

  return (
    <>
      <h2>{d.itemsHeading}</h2>
      {status !== null ? (
        <p
          role="status"
          className={`notice assign-status ${status.kind === 'counted' ? 'notice--success' : 'notice--warning'}`}
        >
          {status.kind === 'open'
            ? d.openNotice(status.unassigned)
            : status.kind === 'counted'
              ? d.countedNotice
              : d.openProblem}
        </p>
      ) : null}
      <ul className="card__rows card detail-shares" aria-label={d.itemsHeading}>
        {lines.map((line) => (
          <li key={line.id} className="card__row card__row--stack">
            <span className="card__who">{line.label}</span>
            <span>{money(line.price)}</span>
            <span className="field__hint card__sub">
              {line.assignees.length === 0 ? d.noOne : whoText(line)}
            </span>
            {line.taxCode !== null || line.coupon > 0 ? (
              <span className="field__hint card__sub" data-testid="receipt-line-tax">
                {[
                  line.taxCode === null ? null : d.taxCode(line.taxCode, line.rate),
                  line.coupon > 0 ? d.coupon(formatDeduction(line.coupon, currency)) : null,
                ]
                  .filter((x): x is string => x !== null)
                  .join(', ')}
              </span>
            ) : null}
          </li>
        ))}
        {extras.map((r) => (
          <li key={r.label} className="card__row">
            <span>{r.label}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <div className="button-row receipt-open-note">
        <Link className="button" to={assignPath(record.id)}>
          {d.assignButton}
        </Link>
      </div>
      {open && view !== null ? (
        <>
          <h2>{d.totalsOpenHeading}</h2>
          <ul className="card__rows card detail-shares">
            {view.members
              .filter((m) => m.total !== 0)
              .map((m) => (
                <li key={m.member_id} className="card__row">
                  <span className="card__who">
                    <Avatar letter={initialOf(memberName(state, m.member_id))} />
                    {memberName(state, m.member_id)}
                  </span>
                  <span>{money(m.total)}</span>
                </li>
              ))}
            <li className="card__row">
              <span>{d.notAssigned}</span>
              <span>{money(view.unassignedAmounts.total)}</span>
            </li>
            <li className="card__row">
              <span>{d.receiptTotal}</span>
              <span>{money(view.receipt.total)}</span>
            </li>
          </ul>
        </>
      ) : null}
    </>
  );
}
