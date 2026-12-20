import { useId, useState } from 'react';
import type { BillPayment, BillReading } from '@balance/receipt-reader';
import { newId } from '@balance/schema';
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
import { formatAmount } from '../../components/money';
import { CheckMark } from '../../components/CheckMark';
import { useExpenseScreenContext } from '../../features/expenses/data';
import { navigateUp } from '../../app/up';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { BillLineSheet } from './BillLineSheet';
import { NotFound } from './NotFound';
import '../../styles/bill-check.css';

type Ctx = NonNullable<ReturnType<typeof useExpenseScreenContext>>;

/** A line of the bill, with an ID while it is on the screen. */
type Line = CheckLine & { id: string };

/** A line being edited in the sheet: its ID, or null for a new line. */
type Editing = { id: string | null } | null;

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
  /** The payments of the bill, with an ID each. */
  payments: readonly (BillPayment & { id: string })[];
}

/** Saving: `busy` while the file is read or the runs are saved. */
type Status = 'idle' | 'busy' | 'saveFailed';

function BillCheckStep({ ctx, expenseId }: { ctx: Ctx; expenseId: string }) {
  const s = t.billCheck;
  const navigate = useNavigate();
  const back = `/expenses/${expenseId}`;
  const [status, setStatus] = useState<Status>('idle');
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  async function pick(file: File) {
    setStatus('busy');
    setFailure(null);
    const result: BillFileResult = await readBillFile(file);
    setStatus('idle');
    if (result.kind === 'failed') {
      setFailure(s.failed[result.reason]);
      return;
    }
    const { reading } = result;
    setRead({
      file: file.name,
      reading,
      payments: reading.payments.map((payment) => ({ ...payment, id: newId() })),
    });
    setLines(
      reading.lines.map(({ kind, amount, from, to, label }) => ({
        id: newId(),
        kind,
        amount,
        from,
        to,
        label,
      })),
    );
  }

  async function save(plan: CheckPlan) {
    setStatus('busy');
    try {
      await saveBillCheck({ groupId: ctx.groupId, memberId: ctx.memberId }, plan);
      navigateUp(navigate, back);
    } catch {
      setStatus('saveFailed');
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={s.title} backTo={back} backLabel={t.common.back} />
      {read === null ? (
        <PickStep
          busy={status === 'busy'}
          failure={failure}
          expenseId={expenseId}
          onFile={(f) => {
            pick(f).catch(reportError);
          }}
        />
      ) : (
        <Checked
          ctx={ctx}
          expenseId={expenseId}
          read={read}
          lines={lines}
          busy={status === 'busy'}
          saveFailed={status === 'saveFailed'}
          onLines={setLines}
          onSave={(plan) => {
            save(plan).catch(reportError);
          }}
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
  lines: Line[];
  busy: boolean;
  saveFailed: boolean;
  onLines: (lines: Line[]) => void;
  onSave: (plan: CheckPlan) => void;
}

function Checked(props: CheckedProps) {
  const { ctx, read, lines } = props;
  const s = t.billCheck;
  const today = dateInZone(ctx.timeZone);
  const [editing, setEditing] = useState<Editing>(null);
  const plan = planBillCheck({
    state: ctx.state,
    runId: props.expenseId,
    lines,
    period: read.reading.period,
    baseCurrency: ctx.currency,
  });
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
      <LinesCard lines={lines} money={money} day={day} onEdit={(id) => setEditing({ id })} />
      <ChangesCard plan={plan} money={money} day={day} />
      {plan.outside === 0 ? null : <p className="field__hint">{s.outside(money(plan.outside))}</p>}
      <PaidCard payments={read.payments} money={money} day={day} />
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
          line={lines.find((l) => l.id === editing.id) ?? null}
          fallback={period ?? { from: today, to: today }}
          onClose={() => setEditing(null)}
          onDone={(line) => {
            props.onLines(withLine(lines, editing.id, line));
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/** The lines with one added (`id` null), fixed, or taken out (`line` null). */
function withLine(lines: readonly Line[], id: string | null, line: CheckLine | null): Line[] {
  if (id === null) return line === null ? [...lines] : [...lines, { ...line, id: newId() }];
  if (line === null) return lines.filter((l) => l.id !== id);
  return lines.map((l) => (l.id === id ? { ...line, id } : l));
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
        <CheckMark state="warn">
          {s.differs(props.money(props.net), props.money(props.total))}
        </CheckMark>
      </Notice>
    );
  }
  return (
    <Notice tone="success" role="status">
      <CheckMark state="ok">{s.addsUp(props.money(props.total))}</CheckMark>
    </Notice>
  );
}

function LinesCard(props: {
  lines: readonly Line[];
  money: (n: number) => string;
  day: (d: string) => string;
  onEdit: (id: string | null) => void;
}) {
  const s = t.billCheck;
  const id = useId();
  const range = (l: CheckLine) =>
    l.from === l.to ? props.day(l.from) : `${props.day(l.from)} – ${props.day(l.to)}`;
  return (
    <Card id={`${id}-title`} title={s.linesTitle}>
      <Rows>
        {props.lines.map((line) => (
          <li key={line.id} className="split-line">
            <button type="button" className="open-row" onClick={() => props.onEdit(line.id)}>
              <span className="split-line__who">
                <span className="split-line__name">{line.label || s.line.title}</span>
                <span className="split-line__sub">
                  {line.kind === 'credit' ? `${range(line)} · ${s.credit}` : range(line)}
                </span>
              </span>
              <span
                className={
                  line.kind === 'credit'
                    ? 'text-amount split-line__amount bill-check__credit'
                    : 'text-amount split-line__amount'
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
              <span className="text-amount split-line__amount">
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
  payments: Read['payments'];
  money: (n: number) => string;
  day: (d: string) => string;
}) {
  const s = t.billCheck;
  const id = useId();
  if (props.payments.length === 0) return null;
  return (
    <Card id={`${id}-title`} title={s.paidTitle}>
      <Rows>
        {props.payments.map((p) => (
          <Row
            key={p.id}
            label={p.amount < 0 ? s.refund : s.payment}
            sub={p.on === null ? undefined : props.day(p.on)}
          >
            <span className="text-amount split-line__amount">{props.money(p.amount)}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}
