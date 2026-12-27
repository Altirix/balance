import type { ReactNode } from 'react';
import { Notice } from '../../components/Notice';
import { Link, useLocation } from '../../app/router';
import {
  isOpenReceipt,
  itemWithWords,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { t } from '../../i18n';
import { OpenRow, Row, Rows } from '../../components/Card';
import { CopyButton } from '../../components/CopyButton';
import { formatAmount, formatPlain } from '../../components/money';
import { snapToMiddle } from '../../components/into-view';
import { PrintedName } from '../../components/PrintedName';
import { memberName } from '../../features/expenses/data';
import { askedItem } from '../../features/expenses/list';
import { receiptNote } from '../../features/expenses/split';
import { extraRows } from '../../features/receipt-assign/extras';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  readReceipt,
  receiptSummaryData,
  whoText,
  type ReceiptLineView,
} from '../../features/receipt-assign/model';
import { createStore, useOwned } from '../../state/store';
import { MemberAvatar, MemberStack } from '../../components/MemberAvatar';
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from '../../components/icons';
import { PicturePlaces, StoredReceiptViewer } from '../receipt-pictures/StoredPictures';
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
  // The item open in place, one at a time; undefined until one is tapped.
  const opened = useOwned(() => createStore<string | null | undefined>(undefined));
  const chosenId = opened.use();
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
  const openId = chosenId === undefined ? foundId : chosenId;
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
      <div className="split-card receipt-items">
        <Rows label={d.itemsHeading}>
          {lines.map((line) => (
            <ItemRow
              key={line.id}
              line={line}
              currency={currency}
              tones={tones}
              cutOut={<PicturePlaces pictures={stored.pictures} places={line.places} />}
              open={line.id === openId}
              found={line.id === foundId}
              onOpen={(next) => opened.set(next ? line.id : null)}
            />
          ))}
          {extras.map((r) => (
            <Row key={r.key} label={r.label}>
              {r.text}
            </Row>
          ))}
        </Rows>
      </div>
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

/** An item: who had it and its price. A tap opens it in place, with where the receipt has it. */
function ItemRow(props: {
  line: ReceiptLineView;
  currency: string;
  tones: ReadonlyMap<string, number>;
  cutOut: ReactNode;
  open: boolean;
  /** The search came for this one: it is brought into view. */
  found: boolean;
  onOpen: (open: boolean) => void;
}) {
  const { line, currency, tones, open } = props;
  const d = t.receipt.detail;
  const note = receiptNote(line, currency);
  const who = line.assignees.length === 0 ? d.noOne : whoText(line.assignees);
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <OpenRow
      label={
        <span ref={props.found ? snapToMiddle : undefined}>
          {line.label}
          {(line.quantity ?? 1) > 1 ? <span className="field__hint"> ×{line.quantity}</span> : null}
          <PrintedName name={line.printed} />
        </span>
      }
      sub={note === '' ? undefined : note}
      aside={
        <>
          <MemberStack
            max={3}
            members={line.assignees.map((a) => ({
              id: a.memberId,
              name: a.name,
              tone: tones.get(a.memberId) ?? 0,
            }))}
          />
          <span className={line.assignees.length === 0 ? 'field__hint' : 'sr-only'}>{who}</span>
        </>
      }
      value={
        <span className="receipt-items__price">
          {formatPlain(line.price, currency)}
          <Chevron className="icon more__row-chevron" />
        </span>
      }
      expanded={open}
      onClick={() => props.onOpen(!open)}
      detail={open ? <ItemDetail line={line} who={who} cutOut={props.cutOut} /> : null}
    />
  );
}

/** An open item: its name to copy, every place the receipt has it (swiped through), and who had it. */
function ItemDetail(props: { line: ReceiptLineView; who: string; cutOut: ReactNode }) {
  const { line } = props;
  const d = t.receipt.detail;
  const s = t.sheets.item;
  const printed = line.printed ?? line.label;
  return (
    <>
      <div className="receipt-items__fact">
        <span>{line.places.length === 0 && line.printed === null ? s.name : d.onReceipt}</span>
        <span className="receipt-items__value">
          <span dir="auto">{printed}</span>
          <CopyButton
            text={printed}
            label={s.copyName}
            copied={s.copied}
            copyFailed={s.copyFailed}
          />
        </span>
      </div>
      {props.cutOut}
      <div className="receipt-items__fact">
        <span>{d.whoHadIt}</span>
        <span className="receipt-items__value">{props.who}</span>
      </div>
    </>
  );
}
