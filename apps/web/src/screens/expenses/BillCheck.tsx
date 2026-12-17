import { useId, useMemo, useState } from 'react';
import type { BillReading } from '@balance/receipt-reader';
import { Link, useNavigate, useParams } from '../../app/router';
import { AmountHero } from '../../components/AmountHero';
import { AddRow, Card, FileRow, Row, Rows } from '../../components/Card';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { readBillFile, type BillFileResult } from '../../features/bill-check/read';
import {
  addsUp,
  planBillCheck,
  savedRuns,
  type CheckLine,
  type CheckPlan,
  type RunPlan,
} from '../../features/bill-check/plan';
import { saveBillCheck } from '../../features/bill-check/save';
import { formatAmount } from '../../features/expenses/format';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { navigateUp } from '../../features/navigation/up';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { BillLineSheet } from './BillLineSheet';
import { NotFound } from './NotFound';
import '../../styles/bill-check.css';

type Ctx = NonNullable<ReturnType<typeof useExpenseScreenContext>>;

/** A line being edited in the sheet: its place in the list, or null for a new line. */
type Editing = { index: number | null } | null;

/**
 * Route "/expenses/:expenseId/bill" (17 Dec, board BillCheck): a supplier's bill put on the runs
 * of the recurring bill this expense is a run of. The PDF is read on the device; its lines are
 * shown, then what each run changes to. Lines can be fixed or added by hand. Save edits the runs
 * (`saveBillCheck`); nothing is saved before.
 */
export function BillCheck() {
  const { expenseId = '' } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted || record.data.recurring_bill_id === null) {
    return <NotFound />;
  }
  return <BillCheckStep key={record.id} ctx={ctx} expenseId={record.id} />;
}

interface Read {
  file: string;
  reading: BillReading;
}

function BillCheckStep({ ctx, expenseId }: { ctx: Ctx; expenseId: string }) {
  const s = t.billCheck;
  const navigate = useNavigate();
  const back = `/expenses/${expenseId}`;
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [lines, setLines] = useState<CheckLine[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);

  async function pick(file: File) {
    setBusy(true);
    setFailure(null);
    const result: BillFileResult = await readBillFile(file);
    setBusy(false);
    if (result.kind === 'failed') {
      setFailure(s.failed[result.reason]);
      return;
    }
    setRead({ file: file.name, reading: result.reading });
    setLines(
      result.reading.lines.map(({ kind, amount, from, to, label }) => ({
        kind,
        amount,
        from,
        to,
        label,
      })),
    );
  }

  async function save(plan: CheckPlan) {
    setBusy(true);
    setSaveFailed(false);
    try {
      await saveBillCheck({ groupId: ctx.groupId, memberId: ctx.memberId }, plan);
      navigateUp(navigate, back);
    } catch {
      setSaveFailed(true);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={s.title} backTo={back} backLabel={t.common.back} />
      {read === null ? (
        <PickStep
          busy={busy}
          failure={failure}
          expenseId={expenseId}
          onFile={(f) => void pick(f)}
        />
      ) : (
        <Checked
          ctx={ctx}
          expenseId={expenseId}
          read={read}
          lines={lines}
          busy={busy}
          saveFailed={saveFailed}
          onLines={setLines}
          onSave={(plan) => void save(plan)}
        />
      )}
    </section>
  );
}

function PickStep(props: {
  busy: boolean;
  failure: string | null;
  expenseId: string;
  onFile: (file: File) => void;
}) {
  const s = t.billCheck;
  const id = useId();
  return (
    <>
      <p className="field__hint">{s.pickHint}</p>
      <Card id={`${id}-title`} title={s.fileTitle}>
        <Rows>
          <FileRow
            id={`${id}-file`}
            label={s.fileLabel}
            value={props.busy ? s.reading : s.choose}
            accept="application/pdf,.pdf"
            disabled={props.busy}
            onFile={props.onFile}
          />
        </Rows>
      </Card>
      <Notice tone="error" role="alert">
        {props.failure}
      </Notice>
      <Link className="button button--secondary" to={`/expenses/${props.expenseId}/edit`}>
        {t.billCheck.typeInstead}
      </Link>
    </>
  );
}

interface CheckedProps {
  ctx: Ctx;
  expenseId: string;
  read: Read;
  lines: CheckLine[];
  busy: boolean;
  saveFailed: boolean;
  onLines: (lines: CheckLine[]) => void;
  onSave: (plan: CheckPlan) => void;
}

function Checked(props: CheckedProps) {
  const { ctx, read, lines } = props;
  const s = t.billCheck;
  const today = dateInZone(ctx.timeZone);
  const [editing, setEditing] = useState<Editing>(null);
  const plan = useMemo(
    () =>
      planBillCheck({
        state: ctx.state,
        runId: props.expenseId,
        lines,
        period: read.reading.period,
        baseCurrency: ctx.currency,
      }),
    [ctx.state, ctx.currency, props.expenseId, lines, read.reading.period],
  );
  const money = (n: number) => formatAmount(n, ctx.currency);
  const day = (d: string) => formatShortDate(d, today);
  const total = read.reading.total;
  const ok = addsUp(lines, total);
  const saving = savedRuns(plan).length;
  const period = read.reading.period;
  return (
    <>
      <AmountHero
        label={ctx.state.expenses[props.expenseId]?.data.title ?? ''}
        labelKind="line"
        sub={
          period === null
            ? s.billOf(day(lines[0]?.from ?? today), read.file)
            : s.billFor(day(period.from), day(period.to), read.file)
        }
      />
      <CheckNotice ok={ok} total={total} net={plan.net} money={money} />
      <LinesCard lines={lines} money={money} day={day} onEdit={(index) => setEditing({ index })} />
      <ChangesCard plan={plan} money={money} day={day} />
      {plan.outside === 0 ? null : <p className="field__hint">{s.outside(money(plan.outside))}</p>}
      <PaidCard reading={read.reading} money={money} day={day} />
      <p className="field__hint">{ok || total === null ? s.saveHint : s.fixFirst}</p>
      <Notice tone="error" role="alert">
        {props.saveFailed && s.saveFailed}
      </Notice>
      <div className="form-actions bill-check__actions">
        <button
          type="button"
          className="button"
          disabled={props.busy || saving === 0 || !(ok || total === null)}
          onClick={() => props.onSave(plan)}
        >
          {props.busy ? t.common.saving : s.save(saving)}
        </button>
        {ok || total === null ? null : (
          <button
            type="button"
            className="button button--secondary"
            disabled={props.busy || saving === 0}
            onClick={() => props.onSave(plan)}
          >
            {s.saveAnyway}
          </button>
        )}
      </div>
      {editing === null ? null : (
        <BillLineSheet
          state={ctx.state}
          today={today}
          currency={ctx.currency}
          line={editing.index === null ? null : (lines[editing.index] ?? null)}
          fallback={period ?? { from: today, to: today }}
          onClose={() => setEditing(null)}
          onDone={(line) => {
            const next = [...lines];
            if (editing.index === null) {
              if (line !== null) next.push(line);
            } else if (line === null) next.splice(editing.index, 1);
            else next[editing.index] = line;
            props.onLines(next);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

function CheckNotice(props: {
  ok: boolean;
  total: number | null;
  net: number;
  money: (n: number) => string;
}) {
  const s = t.billCheck;
  if (props.total === null) return <Notice role="status">{s.noTotal}</Notice>;
  if (!props.ok) {
    return (
      <Notice tone="warning" role="status">
        {s.differs(props.money(props.net), props.money(props.total))}
      </Notice>
    );
  }
  return (
    <p role="status" className="notice notice--success">
      <span aria-hidden="true">✓</span> {s.addsUp(props.money(props.total))}
    </p>
  );
}

function LinesCard(props: {
  lines: readonly CheckLine[];
  money: (n: number) => string;
  day: (d: string) => string;
  onEdit: (index: number | null) => void;
}) {
  const s = t.billCheck;
  const id = useId();
  const range = (l: CheckLine) =>
    l.from === l.to ? props.day(l.from) : `${props.day(l.from)} – ${props.day(l.to)}`;
  return (
    <Card id={`${id}-title`} title={s.linesTitle}>
      <Rows>
        {props.lines.map((line, i) => (
          <li key={i} className="split-line">
            <button type="button" className="open-row" onClick={() => props.onEdit(i)}>
              <span className="split-line__who">
                <span className="split-line__name">{line.label || s.line.title}</span>
                <span className="split-line__sub">
                  {line.kind === 'credit' ? `${range(line)} · ${s.credit}` : range(line)}
                </span>
              </span>
              <span
                className={
                  line.kind === 'credit'
                    ? 'split-line__amount bill-check__credit'
                    : 'split-line__amount'
                }
              >
                {props.money(line.kind === 'credit' ? -line.amount : line.amount)}
              </span>
            </button>
          </li>
        ))}
        <AddRow label={s.addLine} onClick={() => props.onEdit(null)} />
      </Rows>
    </Card>
  );
}

function runMeta(r: RunPlan, money: (n: number) => string): string {
  const s = t.billCheck;
  if (r.problem !== null) return s.problem[r.problem];
  if (r.payload === null) return s.removed;
  if (r.replacesEstimate) return s.replaces;
  return s.change(money(r.after - r.run.amount));
}

function ChangesCard(props: {
  plan: CheckPlan;
  money: (n: number) => string;
  day: (d: string) => string;
}) {
  const s = t.billCheck;
  const id = useId();
  const runs = props.plan.runs;
  return (
    <Card
      id={`${id}-title`}
      title={s.changesTitle}
      count={runs.length > 1 ? s.changesCount(runs.length) : undefined}
    >
      <Rows>
        {runs.length === 0 ? (
          <Row label={s.noChanges} />
        ) : (
          runs.map((r) => (
            <Row key={r.run.id} label={props.day(r.run.date)} sub={runMeta(r, props.money)}>
              <span className="split-line__amount">
                <s className="bill-check__was">
                  {r.run.estimate ? '≈' : ''}
                  {props.money(r.run.amount)}
                </s>{' '}
                {props.money(r.after)}
              </span>
            </Row>
          ))
        )}
      </Rows>
    </Card>
  );
}

function PaidCard(props: {
  reading: BillReading;
  money: (n: number) => string;
  day: (d: string) => string;
}) {
  const s = t.billCheck;
  const id = useId();
  if (props.reading.payments.length === 0) return null;
  return (
    <Card id={`${id}-title`} title={s.paidTitle}>
      <Rows>
        {props.reading.payments.map((p, i) => (
          <Row
            key={i}
            label={p.amount < 0 ? s.refund : s.payment}
            sub={p.on === null ? undefined : props.day(p.on)}
          >
            <span className="split-line__amount">{props.money(p.amount)}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}
