import { useRef, type ReactNode, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { Link, useLocation } from '../../app/router';
import {
  isOpenReceipt,
  itemWithWords,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { t } from '../../i18n';
import { snapToMiddle } from '../../components/into-view';
import { formatAmount } from '../../components/money';
import { memberName } from '../../features/expenses/data';
import { askedItem } from '../../features/expenses/list';
import { receiptNote } from '../../features/expenses/split';
import { extraRows } from '../../features/receipt-assign/extras';
import { assignPath } from '../../features/receipt-assign/constants';
import { readReceipt, receiptSummaryData, whoText } from '../../features/receipt-assign/model';
import { PrintedName } from '../../components/PrintedName';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CheckIcon } from '../../components/icons';
import { LinePeek, type PeekTarget } from '../receipt-pictures/LinePeek';
import { StoredReceiptViewer, storedPeekTarget } from '../receipt-pictures/StoredPictures';
import { useStoredPictures } from '../receipt-pictures/useStoredPictures';
import '../../styles/badge.css';
import '../../styles/card.css';

/** Receipt part of the expense detail; nothing for an expense not split by item. */
export function ReceiptSummary(props: {
  state: ProjectionState;
  record: ExpenseRecord;
  groupId?: string;
}) {
  const { state, record } = props;
  const find = askedItem(useLocation().state);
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
  // Opened from a search in Expenses: the line it met.
  const names = lines.map((line) => `${line.label} ${line.printed ?? ''}`);
  const foundId = lines[itemWithWords(names, find)]?.id ?? null;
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
      <ul className="plain-list card__rows detail-shares" aria-label={d.itemsHeading}>
        {lines.map((line) => (
          <ItemRow
            key={line.id}
            found={line.id === foundId}
            peek={peekOf(storedPeekTarget(stored.pictures, line.position))}
          >
            <span className="card__who" ref={line.id === foundId ? snapToMiddle : undefined}>
              <span className="receipt-item__name">
                {line.label}
                <PrintedName name={line.printed} />
              </span>
            </span>
            <span>{money(line.price)}</span>
            <span className="field__hint card__sub">
              {line.assignees.length === 0 ? d.noOne : whoText(line)}
            </span>
            {line.taxCode !== null || line.coupon > 0 ? (
              <span className="field__hint card__sub" data-testid="receipt-line-tax">
                {receiptNote(line, currency)}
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
        foundKey={foundId}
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
          <ul className="plain-list card__rows detail-shares">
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

function peekOf(target: PeekTarget | null) {
  if (target === null) return null;
  return (row: RefObject<HTMLLIElement | null>) => <LinePeek target={target} holdTarget={row} />;
}

/**
 * Rows here are not edited, so holding the row peeks; the handle is the keyboard's way. A hold on
 * the name selects it instead, to copy it or look it up.
 */
function ItemRow({
  found,
  peek,
  children,
}: {
  found: boolean;
  peek: ((row: RefObject<HTMLLIElement | null>) => ReactNode) | null;
  children: ReactNode;
}) {
  const row = useRef<HTMLLIElement>(null);
  const look = `card__row card__row--stack${found ? ' row-found' : ''}`;
  if (peek === null) {
    return <li className={look}>{children}</li>;
  }
  return (
    <li
      ref={row}
      className={`${look} line-peek-row receipt-item--peek`}
      data-testid="receipt-item-peek-row"
    >
      {peek(row)}
      {children}
    </li>
  );
}
