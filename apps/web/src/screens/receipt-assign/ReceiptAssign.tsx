import { useEffect, useRef, useState } from 'react';
import { useParams } from '../../app/router';
import { receiptFees, type ReceiptAssignView } from '@balance/core';
import type { ItemFee } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { t } from '../../i18n';
import { memberName } from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { extraRows, serviceRow } from '../../features/receipt-assign/extras';
import {
  useAssignController,
  type AssignController,
  type TapProblem,
} from '../../features/receipt-assign/controller';
import {
  assignScreenData,
  readReceipt,
  statusText,
  type AssignMember,
  type ItemInputs,
  type ReceiptStatus,
} from '../../features/receipt-assign/model';
import { MemberChip } from '../../components/MemberChip';
import { LineRow } from './LineRow';
import { LinePeek } from '../receipt-pictures/LinePeek';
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

/** The expense is gone, was deleted, or is not split by item. */
function GoneScreen({
  kind,
  expenseId,
}: {
  kind: 'missing' | 'deleted' | 'not_item';
  expenseId: string;
}) {
  const s = t.receipt.assign;
  const gone = {
    missing: { title: t.common.expenseNotFound, body: s.notFoundBody, alert: false },
    deleted: { title: s.deletedTitle, body: s.deletedBody, alert: true },
    not_item: { title: s.notItemTitle, body: s.notItemBody, alert: false },
  }[kind];
  const back =
    kind === 'not_item'
      ? { to: `/expenses/${expenseId}`, label: s.notItemLink }
      : { to: '/expenses', label: t.common.backToExpenses };
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={gone.title} backTo={back.to} backLabel={back.label} />
      <p role={gone.alert ? 'alert' : undefined}>{gone.body}</p>
    </section>
  );
}

/** "4 of 6 lines", and what is left to go. */
function progressText(total: number, unassigned: number): string {
  const s = t.receipt.assign;
  if (unassigned === 0) return s.progress(total, total);
  return `${s.progress(total - unassigned, total)}. ${t.expenses.common.toGo(String(unassigned))}`;
}

/** Whether every line is counted, that someone edited the receipt, and a failed tap. */
function AssignNotices(props: {
  status: ReceiptStatus;
  edited: boolean;
  onEditedOk: () => void;
  problem: TapProblem;
}) {
  const s = t.receipt.assign;
  const text = statusText(props.status);
  return (
    <>
      {text === null ? null : (
        <Notice tone="warning" role="status" className="assign-status">
          {text}
        </Notice>
      )}
      {props.edited ? (
        <div className="notice notice--info assign-edited" role="status">
          <span>{s.editedNotice}</span>
          <button type="button" className="button button--secondary" onClick={props.onEditedOk}>
            {t.common.ok}
          </button>
        </div>
      ) : null}
      <Notice tone="error" role="alert">
        {props.problem !== null && (props.problem === 'too_large' ? s.tooLarge : s.tapFailed)}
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

  // The receipt as it was when the screen opened, to tell a later edit from a tap.
  const history = ctx.state.history[expenseId] ?? [];
  const opened = useRef<number | null>(null);
  const [acknowledged, setAcknowledged] = useState(0);
  if (ready && opened.current === null) opened.current = history.length;
  const since = Math.max(opened.current ?? history.length, acknowledged);
  const edited = history.slice(since).some((r) => EDIT_TYPES.has(r.eventType));

  const record = source.kind === 'ready' ? source.record : undefined;
  const inputs = controller.inputs;
  const data =
    record === undefined || inputs === null ? null : assignScreenData(ctx.state, record, inputs);

  // The kept receipt pictures, for the peek of each line (02 Architecture 13.5).
  const stored = useStoredPictures(ctx.groupId, ctx.state, inputs);

  // A member who leaves the list hands the choice to the first member.
  const chosen = data?.members.find((m) => m.id === chosenId) ?? data?.members[0];
  if (chosen !== undefined && chosen.id !== chosenId) setChosenId(chosen.id);

  if (source.kind !== 'ready') return <GoneScreen kind={source.kind} expenseId={expenseId} />;
  if (record === undefined || inputs === null || data === null || chosen === undefined) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={s.title} backTo={`/expenses/${expenseId}`} backLabel={s.back} />
        <Notice tone="error" role="alert">
          {s.openProblem}
        </Notice>
      </section>
    );
  }

  const { currency } = record.data;
  const { members, view, lines, tones } = data;
  const nameOf = (id: string) => memberName(ctx.state, id);

  return (
    <section aria-labelledby="screen-title" className="assign">
      <PageHeader title={s.title} backTo={`/expenses/${expenseId}`} backLabel={s.back} />
      <p className="assign__subtitle">{record.data.title}</p>

      <AssignNotices
        status={data.status}
        edited={edited}
        onEditedOk={() => setAcknowledged(history.length)}
        problem={controller.problem}
      />

      <MemberStrip
        members={members}
        chosenId={chosen.id}
        meId={ctx.memberId}
        tones={tones}
        onChoose={setChosenId}
      />
      <p className="assign__mode">
        {chosen.id === ctx.memberId ? s.modeMine : s.modeFor(chosen.name)}
      </p>
      <p className="field__hint">{s.modeHint}</p>

      <ul className="assign-lines" aria-label={t.common.receiptItems}>
        {lines.map((line) => {
          const peek = storedPeekTarget(stored.pictures, line.position);
          return (
            <LineRow
              key={line.id}
              line={line}
              peek={peek === null ? null : <LinePeek target={peek} />}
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
          );
        })}
      </ul>

      <Extras inputs={inputs} view={view} currency={currency} nameOf={nameOf} />

      <Totals
        view={view}
        currency={currency}
        nameOf={nameOf}
        tones={tones}
        listed={new Set(members.map((m) => m.id))}
      />

      <AssignFooter
        expenseId={expenseId}
        controller={controller}
        members={members}
        everyone={data.everyone}
        chosen={chosen}
        mine={chosen.id === ctx.memberId}
        lineCount={lines.length}
        unassigned={view.unassigned.length}
        onChosen={lines.filter((l) => l.assignees.some((a) => a.memberId === chosen.id)).length}
      />
    </section>
  );
}

/**
 * The member a tap is for. The strip scrolls sideways: the chosen member always sits in view, in
 * the middle if it can.
 */
function MemberStrip(props: {
  members: readonly AssignMember[];
  chosenId: string;
  meId: string;
  tones: ReadonlyMap<string, number>;
  onChoose: (memberId: string) => void;
}) {
  const s = t.receipt.assign;
  const strip = useRef<HTMLDivElement>(null);
  const { chosenId } = props;
  const count = props.members.length;
  // The chips are the strip's children, in the order of `members`.
  const at = props.members.findIndex((m) => m.id === chosenId);
  useEffect(() => {
    const row = strip.current;
    const on = row?.children.item(at);
    if (row == null || !(on instanceof HTMLElement)) return;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [at, count]);
  return (
    <div className="assign-sticky">
      <div
        ref={strip}
        role="group"
        aria-label={s.chooserLabel}
        className="assign-strip"
        data-testid="assign-strip"
      >
        {props.members.map((m) => (
          <MemberChip
            key={m.id}
            name={m.name}
            tone={props.tones.get(m.id) ?? 0}
            aria-pressed={m.id === chosenId}
            aria-label={s.chooserMember(m.name, m.id === props.meId)}
            title={m.name}
            onClick={() => props.onChoose(m.id)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Split the rest (among everyone or the members picked), clear the chosen member, and the bar
 * with the progress and Done.
 */
function AssignFooter(props: {
  expenseId: string;
  controller: AssignController;
  members: readonly AssignMember[];
  everyone: readonly string[];
  chosen: AssignMember;
  mine: boolean;
  lineCount: number;
  unassigned: number;
  /** Lines the chosen member is on. */
  onChosen: number;
}) {
  const s = t.receipt.assign;
  const { controller, chosen } = props;
  // The members picked for "Split the rest", while the picker is open.
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [note, setNote] = useState('');

  const applySplit = (ids: readonly string[]) => {
    const n = controller.splitRest(ids);
    setNote(s.splitDone(n, ids.length));
    setPicked(null);
  };

  return (
    <>
      <div className="assign-actions">
        <button
          type="button"
          className="button button--secondary"
          disabled={props.unassigned === 0}
          aria-expanded={picked !== null}
          onClick={() => setPicked(picked === null ? new Set(props.everyone) : null)}
        >
          {s.splitRestChoose}
        </button>
        {props.unassigned === 0 ? <p className="field__hint">{s.splitRestNone}</p> : null}
        {picked === null ? null : (
          <SplitPicker
            members={props.members}
            picked={picked}
            onChange={setPicked}
            onApply={() => applySplit([...picked])}
            onCancel={() => setPicked(null)}
          />
        )}
        <button
          type="button"
          className="button button--secondary"
          disabled={props.onChosen === 0}
          onClick={() => {
            const n = controller.clearMember(chosen.id);
            setNote(s.clearDone(chosen.name, n));
          }}
        >
          {props.mine ? s.clearMine : s.clearFor(chosen.name)}
        </button>
        <p role="status" className="field__hint">
          {note}
        </p>
      </div>
      <p className="field__hint">{s.offlineHint}</p>

      <div className="assign-bar">
        <span className="assign-bar__left" data-testid="assign-left">
          {progressText(props.lineCount, props.unassigned)}
        </span>
        {/* Nothing left to split: the count already says so, so the shortcut goes. */}
        {props.unassigned === 0 ? null : (
          <button
            type="button"
            className="button button--secondary assign-bar__split"
            aria-label={s.splitRest}
            onClick={() => applySplit(props.everyone)}
          >
            {t.common.splitTheRest}
          </button>
        )}
        <UpLink className="button assign-bar__done" to={`/expenses/${props.expenseId}`}>
          {t.common.done}
        </UpLink>
      </div>
    </>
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
        {rows.map((r) => (
          <li key={r.key} className="assign-extras__row">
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
