import { useRef, type ReactNode, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { Link } from '../../app/router';
import { isOpenReceipt, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import { formatAmount, formatDeduction } from '../../features/expenses/format';
import { memberName } from '../../features/expenses/members';
import { extraRows } from '../../features/receipt-assign/extras';
import { assignPath } from '../../features/receipt-assign/constants';
import { readReceipt, receiptSummaryData, whoText } from '../../features/receipt-assign/model';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CheckIcon } from '../../components/icons';
import { LinePeek, type PeekTarget } from '../receipt-pictures/LinePeek';
import { StoredReceiptViewer, storedPeekTarget } from '../receipt-pictures/StoredPictures';
import { useStoredPictures } from '../receipt-pictures/useStoredPictures';

/**
 * Receipt part of the expense detail: who had what, the extras, the state of the receipt,
 * what each member owes so far while it is open, and the Assign items button. It renders nothing
 * for an expense that does not use the item split.
 */
export function ReceiptSummary(props: {
  state: ProjectionState;
  record: ExpenseRecord;
  groupId?: string;
}) {
  const { state, record } = props;
  const source = readReceipt(state, record.id);
  const stored = useStoredPictures(
    props.groupId ?? '',
    state,
    source.kind === 'ready' && props.groupId !== undefined ? source.inputs : null,
  );
  if (source.kind !== 'ready') return null;
  const d = t.receipt.detail;
  const { inputs } = source;
  const { currency } = record.data;
  const { lines, view, status, tones } = receiptSummaryData(state, record, inputs);
  const open = isOpenReceipt(record.data.split);
  const money = (n: number) => formatAmount(n, currency);
  const extras = extraRows(inputs, currency, d);

  return (
    <>
      <div className="receipt-items__head">
        <h2>{d.itemsHeading}</h2>
        {status?.kind === 'counted' ? (
          <span role="status" className="badge badge--success">
            <CheckIcon className="icon" />
            {d.allAssigned}
          </span>
        ) : null}
      </div>
      {status !== null && status.kind !== 'counted' ? (
        <Notice tone="warning" role="status" className="assign-status">
          {status.kind === 'open' ? d.openNotice(status.unassigned) : d.openProblem}
        </Notice>
      ) : null}
      <ul className="card__rows card detail-shares" aria-label={d.itemsHeading}>
        {lines.map((line) => (
          <ItemRow key={line.id} peek={peekOf(storedPeekTarget(stored.pictures, line.position))}>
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
          </ItemRow>
        ))}
        {extras.map((r) => (
          <li key={r.key} className="card__row">
            <span>{r.label}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <StoredReceiptViewer
        pictures={stored.pictures}
        tops={stored.tops}
        lines={lines.map((l) => ({ id: l.id, label: l.label, position: l.position }))}
      />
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
                    <MemberAvatar
                      name={memberName(state, m.member_id)}
                      index={tones.get(m.member_id) ?? 0}
                      size="row"
                    />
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

/** The peek handle of a line read from a kept picture, or null. */
function peekOf(target: PeekTarget | null) {
  if (target === null) return null;
  return (row: RefObject<HTMLLIElement | null>) => <LinePeek target={target} holdTarget={row} />;
}

/**
 * One saved receipt line. Rows here are not edited, so holding the row itself peeks at where it
 * was read; the handle at the row start is the way for a keyboard and a screen reader.
 */
function ItemRow({
  peek,
  children,
}: {
  /** The peek handle, held by the row. Null: the line was not read from a kept picture. */
  peek: ((row: RefObject<HTMLLIElement | null>) => ReactNode) | null;
  children: ReactNode;
}) {
  const row = useRef<HTMLLIElement>(null);
  if (peek === null) return <li className="card__row card__row--stack">{children}</li>;
  return (
    <li
      ref={row}
      className="card__row card__row--stack line-peek-row receipt-item--peek"
      data-testid="receipt-item-peek-row"
    >
      {peek(row)}
      {children}
    </li>
  );
}
