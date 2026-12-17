import { useEffect, useMemo, useRef, useState } from 'react';
import { memberTones } from '../../group/local';
import { useParams } from '../../app/router';
import { receiptFees, type ReceiptAssignView } from '@balance/core';
import type { ItemFee } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { t } from '../../i18n';
import { memberName } from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { extraRows, serviceRow } from '../../features/receipt-assign/extras';
import { useAssignController } from '../../features/receipt-assign/controller';
import {
  assignMembers,
  everyoneIds,
  readReceipt,
  receiptLines,
  receiptStatus,
  safeAssignView,
  statusText,
  type ItemInputs,
} from '../../features/receipt-assign/model';
import { MemberAvatar } from '../../components/MemberAvatar';
import { LineRow } from './LineRow';
import { storedPeekTarget } from '../receipt-pictures/StoredPictures';
import { useStoredPictures } from '../receipt-pictures/useStoredPictures';
import { Totals } from './Totals';
import { UpLink } from '../../components/UpLink';
import { Notice } from '../../components/Notice';

/** Event types that change the lines or the receipt as a whole (not a tap, not a rate check). */
const EDIT_TYPES: ReadonlySet<string> = new Set([
  'expense.updated',
  'expense.restored',
  'entity.rolled_back',
]);

/**
 * Assign items: tap the lines a member had. Any member can choose for any member (D21).
 * Taps queue as `expense.items_assigned` events and show at once, offline too. The screen reads
 * the live state, so taps of other members arrive with no reload.
 */
export function ReceiptAssign(props: { tapWindowMs?: number }) {
  const { expenseId = '' } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) {
    return (
      <LoadingScreen
        title={t.receipt.assign.title}
        backTo="/expenses"
        text={t.receipt.assign.loading}
      />
    );
  }
  return <AssignScreen ctx={ctx} expenseId={expenseId} tapWindowMs={props.tapWindowMs} />;
}

function Gone(props: { title: string; body: string; link: string; to: string; alert?: boolean }) {
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={props.title} backTo={props.to} backLabel={props.link} />
      <p role={props.alert ? 'alert' : undefined}>{props.body}</p>
    </section>
  );
}

/** The expense is gone, was deleted, or is not split by item. */
function GoneScreen({
  kind,
  expenseId,
}: {
  kind: 'missing' | 'deleted' | 'not_item';
  expenseId: string;
}) {
  const s = t.receipt.assign;
  if (kind === 'missing') {
    return (
      <Gone
        title={t.common.expenseNotFound}
        body={s.notFoundBody}
        link={t.common.backToExpenses}
        to="/expenses"
      />
    );
  }
  if (kind === 'deleted') {
    return (
      <Gone
        title={s.deletedTitle}
        body={s.deletedBody}
        link={t.common.backToExpenses}
        to="/expenses"
        alert
      />
    );
  }
  return (
    <Gone
      title={s.notItemTitle}
      body={s.notItemBody}
      link={s.notItemLink}
      to={`/expenses/${expenseId}`}
    />
  );
}

/** "4 of 6 lines", and what is left to go. */
function progressText(total: number, unassigned: number): string {
  const s = t.receipt.assign;
  if (unassigned === 0) return s.progress(total, total);
  return `${s.progress(total - unassigned, total)}. ${t.expenses.common.toGo(String(unassigned))}`;
}

interface AssignNoticesProps {
  status: ReturnType<typeof receiptStatus>;
  edited: boolean;
  onEditedOk: () => void;
  failed: boolean;
  tooLarge: boolean;
}

/** Whether every line is counted, that someone edited the receipt, and a failed tap. */
function AssignNotices({ status, edited, onEditedOk, failed, tooLarge }: AssignNoticesProps) {
  const s = t.receipt.assign;
  return (
    <>
      <p
        role="status"
        className={`notice assign-status ${status.kind === 'counted' ? 'notice--success' : 'notice--warning'}`}
      >
        {statusText(status)}
      </p>
      {edited ? (
        <div className="notice notice--info assign-edited" role="status">
          <span>{s.editedNotice}</span>
          <button type="button" className="button button--secondary" onClick={onEditedOk}>
            {t.common.ok}
          </button>
        </div>
      ) : null}
      <Notice tone="error" role="alert">
        {failed && (tooLarge ? s.tooLarge : s.tapFailed)}
      </Notice>
    </>
  );
}

function AssignScreen(props: {
  ctx: ExpenseScreenContext;
  expenseId: string;
  tapWindowMs: number | undefined;
}) {
  const { ctx, expenseId } = props;
  const s = t.receipt.assign;
  const source = readReceipt(ctx.state, expenseId);
  const ready = source.kind === 'ready';
  const controller = useAssignController({
    groupId: ctx.groupId,
    authorId: ctx.memberId,
    expenseId,
    inputs: source.kind === 'ready' ? source.inputs : null,
    pendingEventIds: ctx.state.pendingEventIds,
    enabled: ready,
    windowMs: props.tapWindowMs,
  });

  const [chosenId, setChosenId] = useState(ctx.memberId);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [note, setNote] = useState('');

  // The receipt as it was when the screen opened, to tell a later edit from a tap.
  const history = ctx.state.history[expenseId] ?? [];
  const opened = useRef<number | null>(null);
  const [acknowledged, setAcknowledged] = useState(0);
  if (ready && opened.current === null) opened.current = history.length;
  const since = Math.max(opened.current ?? history.length, acknowledged);
  const edited = history.slice(since).some((r) => EDIT_TYPES.has(r.eventType));

  const record = source.kind === 'ready' ? source.record : undefined;
  const inputs = controller.inputs;
  const members = useMemo(
    () => (record === undefined || inputs === null ? [] : assignMembers(ctx.state, record, inputs)),
    [ctx.state, record, inputs],
  );
  const view = useMemo(
    () =>
      inputs === null
        ? null
        : safeAssignView(
            inputs,
            members.map((m) => m.id),
          ),
    [inputs, members],
  );

  // The kept receipt pictures, for the peek of each line (02 Architecture 13.5).
  const stored = useStoredPictures(ctx.groupId, ctx.state, inputs);

  // A tap on the chosen member that leaves them out of the list falls back to the first member.
  const chosen = members.find((m) => m.id === chosenId) ?? members[0];
  useEffect(() => {
    if (chosen !== undefined && chosen.id !== chosenId) setChosenId(chosen.id);
  }, [chosen, chosenId]);

  // The strip scrolls sideways: the chosen member always sits in view, in the middle if it can.
  const strip = useRef<HTMLDivElement>(null);
  const chosenKey = chosen?.id;
  useEffect(() => {
    const row = strip.current;
    const on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row === null || row === undefined || on === null || on === undefined) return;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [chosenKey, members.length]);

  if (source.kind !== 'ready') return <GoneScreen kind={source.kind} expenseId={expenseId} />;
  if (record === undefined || inputs === null || view === null || chosen === undefined) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={s.title} backTo={`/expenses/${expenseId}`} backLabel={s.back} />
        <p role="alert" className="notice notice--error">
          {s.openProblem}
        </p>
      </section>
    );
  }

  const { currency } = record.data;
  const lines = receiptLines(ctx.state, record, inputs);
  const status = receiptStatus(view);
  const mine = chosen.id === ctx.memberId;
  const everyone = everyoneIds(ctx.state, record);
  const nameOf = (id: string) => memberName(ctx.state, id);
  const tones = memberTones(ctx.state);
  const listed = new Set(members.map((m) => m.id));
  const unassignedCount = view.unassigned.length;
  const onChosen = lines.filter((l) => l.assignees.some((a) => a.memberId === chosen.id)).length;

  const applySplit = (ids: readonly string[]) => {
    const n = controller.splitRest(ids);
    setNote(s.splitDone(n, ids.length));
    setChoosing(false);
  };

  return (
    <section aria-labelledby="screen-title" className="assign">
      <PageHeader title={s.title} backTo={`/expenses/${expenseId}`} backLabel={s.back} />
      <p className="assign__subtitle">{record.data.title}</p>

      <AssignNotices
        status={status}
        edited={edited}
        onEditedOk={() => setAcknowledged(history.length)}
        failed={controller.failed}
        tooLarge={controller.tooLarge}
      />

      <div className="assign-sticky">
        <div
          ref={strip}
          role="group"
          aria-label={s.chooserLabel}
          className="assign-strip"
          data-testid="assign-strip"
        >
          {members.map((m) => (
            <button
              key={m.id}
              type="button"
              className="chip assign-chip"
              aria-pressed={m.id === chosen.id}
              aria-label={s.chooserMember(m.name, m.id === ctx.memberId)}
              title={m.name}
              onClick={() => setChosenId(m.id)}
            >
              <MemberAvatar name={m.name} index={tones.get(m.id) ?? 0} size="row" />
              <span className="assign-chip__name" aria-hidden="true" dir="auto">
                {m.name}
              </span>
            </button>
          ))}
        </div>
      </div>
      <p className="assign__mode">{mine ? s.modeMine : s.modeFor(chosen.name)}</p>
      <p className="field__hint">{s.modeHint}</p>

      <ul className="assign-lines" aria-label={t.common.receiptItems}>
        {lines.map((line) => (
          <LineRow
            key={line.id}
            line={line}
            peek={storedPeekTarget(stored.pictures, line.position)}
            currency={currency}
            chosen={chosen}
            members={members}
            tones={tones}
            open={openLine === line.id}
            disabled={false}
            onToggle={() => controller.toggle(line.id, chosen.id)}
            onOpenChange={(open) => setOpenLine(open ? line.id : null)}
            onWeight={(memberId, weight) => controller.setWeight(line.id, memberId, weight)}
          />
        ))}
      </ul>

      <Extras inputs={inputs} view={view} currency={currency} nameOf={nameOf} />

      <Totals view={view} currency={currency} nameOf={nameOf} tones={tones} listed={listed} />

      <div className="assign-actions">
        <button
          type="button"
          className="button button--secondary"
          disabled={unassignedCount === 0}
          aria-expanded={choosing}
          onClick={() => {
            setPicked(new Set(everyone));
            setChoosing(!choosing);
          }}
        >
          {s.splitRestChoose}
        </button>
        {unassignedCount === 0 ? <p className="field__hint">{s.splitRestNone}</p> : null}
        {choosing ? (
          <SplitPicker
            members={members}
            picked={picked ?? new Set()}
            onChange={setPicked}
            onApply={() => applySplit([...(picked ?? [])])}
            onCancel={() => setChoosing(false)}
          />
        ) : null}
        <button
          type="button"
          className="button button--secondary"
          disabled={onChosen === 0}
          onClick={() => {
            const n = controller.clearMember(chosen.id);
            setNote(s.clearDone(chosen.name, n));
          }}
        >
          {mine ? s.clearMine : s.clearFor(chosen.name)}
        </button>
        <p role="status" className="field__hint">
          {note}
        </p>
      </div>
      <p className="field__hint">{s.offlineHint}</p>

      <div className="assign-bar">
        <span className="assign-bar__left" data-testid="assign-left">
          {progressText(lines.length, unassignedCount)}
        </span>
        {/* Nothing left to split: the count already says so, so the shortcut goes. */}
        {unassignedCount === 0 ? null : (
          <button
            type="button"
            className="button button--secondary assign-bar__split"
            aria-label={s.splitRest}
            onClick={() => applySplit(everyone)}
          >
            {t.common.splitTheRest}
          </button>
        )}
        <UpLink className="button assign-bar__done" to={`/expenses/${expenseId}`}>
          {t.common.done}
        </UpLink>
      </div>
    </section>
  );
}

/**
 * Discount, tax, service, and tip of the receipt. They are shared in proportion to the items,
 * except a service charge with its own rule (04 Algorithms 3.16), which its row names. The rule
 * is changed on the expense form: an edit here would replace taps that other phones made.
 */
function Extras(props: {
  inputs: ItemInputs;
  view: ReceiptAssignView;
  currency: string;
  nameOf: (memberId: string) => string;
}) {
  const { inputs, view, currency } = props;
  const s = t.receipt.assign;
  const feeRow = (fee: ItemFee) =>
    serviceRow(fee, s.service, t.expenses.serviceSplit, props.nameOf);
  const fees = receiptFees(inputs);
  const hasService = fees.length > 0;
  const ownRule = fees.some((fee) => feeRow(fee).ownRule);
  const rows = extraRows(inputs, currency, s, view.taxGroups, (fee) => feeRow(fee).label);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="assign-extras-title" className="assign-extras">
      <h2 id="assign-extras-title">{ownRule ? s.extrasHeadingFee : s.extrasHeading}</h2>
      <ul className="assign-extras__list">
        {rows.map((r, i) => (
          <li key={`${i}-${r.label}`} className="assign-extras__row">
            <span>{r.label}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      {hasService ? <p className="field__hint">{s.feeHint}</p> : null}
    </section>
  );
}

function SplitPicker(props: {
  members: readonly { id: string; name: string }[];
  picked: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const s = t.receipt.assign;
  return (
    <div role="group" aria-label={s.splitRestGroup} className="assign-picker">
      {props.members.map((m) => (
        <label key={m.id} className="assign-picker__row">
          <input
            type="checkbox"
            checked={props.picked.has(m.id)}
            onChange={(e) => {
              const next = new Set(props.picked);
              if (e.target.checked) next.add(m.id);
              else next.delete(m.id);
              props.onChange(next);
            }}
          />
          <span>{m.name}</span>
        </label>
      ))}
      {props.picked.size === 0 ? <p className="field__error">{s.splitRestMemberNeeded}</p> : null}
      <div className="button-row">
        <button
          type="button"
          className="button"
          disabled={props.picked.size === 0}
          onClick={props.onApply}
        >
          {t.common.splitTheRest}
        </button>
        <button type="button" className="button button--secondary" onClick={props.onCancel}>
          {t.common.cancel}
        </button>
      </div>
    </div>
  );
}
