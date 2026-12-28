import { useRef, useState, type ReactNode } from 'react';
import { useLocation, useParams } from '../../app/router';
import type { ExpenseRecord } from '@balance/core';
import { PageHeader } from '../../components/PageHeader';
import { NotFound } from '../NotFound';
import { LoadingScreen } from '../../components/LoadingScreen';
import { t } from '../../i18n';
import { memberName } from '../../features/expenses/data';
import { askedItem } from '../../features/expenses/list';
import { evaluateSplit, newSplitDraft } from '../../features/expenses/split';
import { livePresets } from '../../features/presets';
import { type GroupView, useGroupView } from '../../features/settlements/group-view';
import {
  useAssignController,
  useReceiptItems,
  type AssignController,
  type TapProblem,
} from '../../features/receipt-assign/controller';
import {
  assignScreenData,
  readReceipt,
  statusText,
  type AssignMember,
  type AssignScreenData,
  type ItemInputs,
} from '../../features/receipt-assign/model';
import { AssignItems } from '../expenses/AssignItems';
import { ItemsCount } from '../expenses/ItemsView';
import { Totals } from './Totals';
import { UpLink } from './UpLink';
import { Notice } from '../../components/Notice';

/** Not a tap, not a rate check. */
const EDIT_TYPES: ReadonlySet<string> = new Set([
  'expense.updated',
  'expense.restored',
  'entity.rolled_back',
]);

/** Any member can choose for any member (D21); taps show at once, offline too. */
export function ReceiptAssign(props: { tapWindowMs?: number }) {
  const { expenseId = '' } = useParams();
  const ctx = useGroupView();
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

function GoneScreen({
  kind,
  expenseId,
}: {
  kind: 'missing' | 'deleted' | 'not_item';
  expenseId: string;
}) {
  const s = t.receipt.assign;
  if (kind === 'not_item') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader
          title={s.notItemTitle}
          backTo={`/expenses/${expenseId}`}
          backLabel={s.notItemLink}
        />
        <p>{s.notItemBody}</p>
      </section>
    );
  }
  const back = { to: '/expenses', label: t.common.backToExpenses };
  return kind === 'missing' ? (
    <NotFound body={s.notFoundBody} back={back} />
  ) : (
    <NotFound title={s.deletedTitle} body={s.deletedBody} back={back} alert />
  );
}

function AssignScreen(props: {
  ctx: GroupView;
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
  const { inputs } = controller;
  if (source.kind !== 'ready') return <GoneScreen kind={source.kind} expenseId={expenseId} />;
  const { record } = source;
  const data = inputs === null ? null : assignScreenData(ctx.state, record, inputs);
  if (inputs === null || data === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={s.title} backTo={`/expenses/${expenseId}`} backLabel={s.back} />
        <Notice tone="error" role="alert">
          {s.openProblem}
        </Notice>
      </section>
    );
  }
  return (
    <ReceiptItems ctx={ctx} record={record} inputs={inputs} data={data} controller={controller} />
  );
}

/** The receipt in the Assign items of a new expense; what changes is saved as it changes. */
function ReceiptItems(props: {
  ctx: GroupView;
  record: ExpenseRecord;
  inputs: ItemInputs;
  data: AssignScreenData;
  controller: AssignController;
}) {
  const { ctx, record, data, controller } = props;
  const { view, tones } = data;
  const { currency, title } = record.data;
  const [note, setNote] = useState('');
  const find = askedItem(useLocation().state);
  const receipt = useReceiptItems(
    {
      groupId: ctx.groupId,
      memberId: ctx.memberId,
      expenseId: record.id,
      baseCurrency: ctx.state.group?.data.base_currency ?? currency,
    },
    record,
    props.inputs,
    controller,
  );
  const { items } = receipt;
  const evaluation = evaluateSplit(
    { ...newSplitDraft([]), method: 'item', items },
    {
      total: null,
      refund: false,
      currency,
      groupMemberIds: Object.keys(ctx.state.members),
      openReceipt: true,
    },
  );
  const splitRest = (ids: readonly string[]) =>
    setNote(t.receipt.assign.splitDone(controller.splitRest(ids), ids.length));
  const to = `/expenses/${record.id}`;
  return (
    <AssignItems
      items={items}
      members={data.members}
      tones={tones}
      meId={ctx.memberId}
      evaluation={evaluation}
      total={null}
      currency={currency}
      stored={{ groupId: ctx.groupId, state: ctx.state }}
      presets={livePresets(ctx.state)}
      onChange={receipt.change}
      find={find}
      receiptName={title}
      header={
        <PageHeader
          title={t.receipt.assign.title}
          backTo={to}
          backLabel={t.receipt.assign.back}
          action={<ItemsCount count={items.lines.length} />}
        />
      }
      notices={
        <AssignNotices
          ctx={ctx}
          expenseId={record.id}
          status={statusText(data.status)}
          isOwn={receipt.isOwn}
          problem={receipt.failed ? 'edit' : controller.problem}
        />
      }
      more={({ chosen }) => (
        <>
          <Totals
            view={view}
            currency={currency}
            nameOf={(id) => memberName(ctx.state, id)}
            tones={tones}
            listed={new Set(data.members.map((m) => m.id))}
          />
          <AssignTools
            data={data}
            chosen={chosen}
            meId={ctx.memberId}
            note={note}
            onSplitRest={() => splitRest(chosen.map((m) => m.id))}
            onClear={() => {
              const lines = controller.clearMembers(chosen.map((m) => m.id));
              const [only] = chosen;
              setNote(
                chosen.length === 1 && only !== undefined
                  ? t.receipt.assign.clearDone(only.name, lines)
                  : t.receipt.assign.clearSeveralDone(chosen.length, lines),
              );
            }}
          />
        </>
      )}
      footer={() => (
        <AssignFooter
          unassigned={view.unassigned.length}
          onSplitRest={() => splitRest(data.everyone)}
        >
          <UpLink className="button" to={to}>
            {t.common.done}
          </UpLink>
        </AssignFooter>
      )}
    />
  );
}

function AssignNotices(props: {
  ctx: GroupView;
  expenseId: string;
  status: string | null;
  isOwn: (version: number) => boolean;
  problem: TapProblem | 'edit';
}) {
  const s = t.receipt.assign;
  // The receipt as it was when the screen opened, to tell a later edit from a tap.
  const history = props.ctx.state.history[props.expenseId] ?? [];
  const opened = useRef(history.length);
  const [acknowledged, setAcknowledged] = useState(0);
  const edited = history
    .slice(Math.max(opened.current, acknowledged))
    .some((r) => EDIT_TYPES.has(r.eventType) && !props.isOwn(r.record.version));
  const problems = { failed: s.tapFailed, too_large: s.tooLarge, edit: s.editFailed };
  return (
    <>
      <Notice tone="warning" role="status">
        {props.status}
      </Notice>
      {edited ? (
        <div className="notice notice--info assign-edited" role="status">
          <span>{s.editedNotice}</span>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => setAcknowledged(history.length)}
          >
            {t.common.ok}
          </button>
        </div>
      ) : null}
      <Notice tone="error" role="alert">
        {props.problem !== null && problems[props.problem]}
      </Notice>
    </>
  );
}

/** For the chosen people: giving them the items left, and taking them off every item. */
function AssignTools(props: {
  data: AssignScreenData;
  chosen: readonly AssignMember[];
  meId: string;
  note: string;
  onSplitRest: () => void;
  onClear: () => void;
}) {
  const s = t.receipt.assign;
  const { data, chosen } = props;
  const [first] = chosen;
  const has = data.lines.some((l) =>
    l.assignees.some((a) => chosen.some((m) => m.id === a.memberId)),
  );
  const forChosen = (
    mine: string,
    one: (name: string) => string,
    several: (n: number) => string,
  ) =>
    first === undefined || (chosen.length === 1 && first.id === props.meId)
      ? mine
      : chosen.length === 1
        ? one(first.name)
        : several(chosen.length);
  return (
    <div className="button-row button-row--stack">
      {data.view.unassigned.length === 0 ? null : (
        <button
          type="button"
          className="button button--secondary"
          disabled={first === undefined}
          onClick={props.onSplitRest}
        >
          {forChosen(s.restMine, s.restFor, s.restSeveral)}
        </button>
      )}
      <button
        type="button"
        className="button button--secondary"
        disabled={!has}
        onClick={props.onClear}
      >
        {forChosen(s.clearMine, s.clearFor, s.clearSeveral)}
      </button>
      <p role="status" className="field__hint">
        {props.note}
      </p>
    </div>
  );
}

/** "4 items left. Not in balances yet." over Split the rest and Done (board Scan). */
function AssignFooter(props: { unassigned: number; onSplitRest: () => void; children: ReactNode }) {
  const { unassigned } = props;
  return (
    <div className="form-actions">
      <p role="status" className="text-meta form-actions__summary">
        {unassigned === 0 ? t.receipt.detail.allAssigned : t.receipt.assign.left(unassigned)}
      </p>
      <div className="button-row button-row--fill">
        {unassigned === 0 ? null : (
          <button
            type="button"
            className="button button--secondary"
            aria-label={t.receipt.assign.splitRest}
            onClick={props.onSplitRest}
          >
            {t.common.splitTheRest}
          </button>
        )}
        {props.children}
      </div>
    </div>
  );
}
