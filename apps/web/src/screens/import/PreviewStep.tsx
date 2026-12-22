import { todayOf } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import type { ReactNode } from 'react';
import type {
  CurrencyCheck,
  ImportIssue,
  ImportPlan,
  BlockerCode,
  WarningCode,
} from '@balance/core';
import { useImport, type SourceId } from '../../features/import';
import { formatSigned } from '../../components/money';
import { Card, Row, Rows } from '../../components/Card';
import { Hint } from './BackupParts';
import { StepTitle } from './StepHeading';
import { t } from '../../i18n';
import { FieldError, Notice } from '../../components/Notice';
import { CheckMark } from '../../components/CheckMark';

/** Most warnings, blockers, and left out rows that the preview lists. The rest is counted. */
const PREVIEW_LIST_LIMIT = 100;

const s = t.splitwise.preview;

/**
 * Step 4: the preview. `planSplitwiseImport` runs in the worker. The screen shows counts, the date
 * range, one balance card for each currency (the balance that the import creates, the file's value
 * under it, and a text mark that is not colour only), warnings, left out rows, and blockers with
 * their line numbers. Every text from the file is a plain text child.
 */
export function PreviewStep({ source }: { source: SourceId }) {
  const { plan, planFailed, tooLarge } = useImport().view;
  return (
    <>
      <Hint>{s.nothingSaved}</Hint>
      <FieldError>{planFailed && s.failed}</FieldError>
      <Hint status>{!planFailed && plan === null && s.working}</Hint>
      {planFailed || plan === null ? null : (
        <>
          <FieldError>{tooLarge && s.tooLarge}</FieldError>
          <PlanView plan={plan} source={source} />
        </>
      )}
    </>
  );
}

/**
 * Text of one issue. Settle Up warnings have English texts of their own in the strings file. The
 * receipt count comes from the fixed message of the importer (`<n> rows have a receipt link`).
 */
function issueText(issue: ImportIssue<BlockerCode | WarningCode>): string {
  if (issue.code === 'RECEIPTS_NOT_IMPORTED') {
    return s.receiptsNotImported(Number(/^(\d+) /.exec(issue.message)?.[1] ?? 0));
  }
  return s.warningText[issue.code] ?? issue.message;
}

/** A list of issues as a card under its label, with the line of each as the second line. */
function IssueList(props: {
  title: string;
  about: string;
  issues: readonly ImportIssue<BlockerCode | WarningCode>[];
  id: string;
  alert: boolean;
}) {
  const { issues } = props;
  if (issues.length === 0) return null;
  return (
    <div {...(props.alert ? { role: 'alert' } : {})}>
      <Card id={props.id} title={props.title}>
        <Rows>
          {issues.slice(0, PREVIEW_LIST_LIMIT).map((issue) => (
            <Row
              key={`${issue.code}:${issue.line ?? ''}:${issue.column ?? ''}:${issue.message}`}
              className="split-line--wrap"
              label={issueText(issue)}
              sub={issue.line === null ? undefined : s.line(issue.line, issue.column)}
            />
          ))}
        </Rows>
      </Card>
      <p className="field__hint">
        {props.about}
        {issues.length > PREVIEW_LIST_LIMIT ? ` ${s.more(issues.length - PREVIEW_LIST_LIMIT)}` : ''}
      </p>
    </div>
  );
}

/** ✓ or ✗ after an amount; the word stays for screen readers, and shows when it differs. */
function MatchMark({ ok, noTotal }: { ok: boolean; noTotal: boolean }) {
  const text = noTotal ? s.matchNoTotal : ok ? s.matchYes : s.matchNo;
  return (
    <span className={`import-match ${ok ? 'import-match--yes' : 'import-match--no'}`}>
      <CheckMark state={ok ? 'ok' : 'bad'} />{' '}
      <span className={ok ? 'sr-only' : undefined}>{text}</span>
    </span>
  );
}

/** One currency: the balance after the import of each member, the file's value as the sub line. */
function CurrencyCard(props: { check: CurrencyCheck; baseCurrency: string; fromRows: boolean }) {
  const { check, fromRows } = props;
  const money = (v: number) => formatSigned(v, check.currency);
  return (
    <>
      <Card
        id={`import-currency-${check.currency}`}
        title={s.currencyHeading(check.currency, check.rate, props.baseCurrency, check.isBase)}
      >
        <Rows label={s.balanceLabel(check.currency)}>
          {check.members.map((m) => {
            const file = fromRows ? m.columnSum : m.totalRow;
            return (
              <Row
                key={m.index}
                label={m.name}
                sub={
                  file === null
                    ? s.matchNoTotal
                    : (fromRows ? s.rowsSumValue : s.fileValue)(money(file))
                }
              >
                <span className="import__amount">
                  {money(m.imported)} <MatchMark ok={m.matches} noTotal={file === null} />
                </span>
              </Row>
            );
          })}
        </Rows>
      </Card>
      {check.matches ? null : <Notice tone="warning">{s.currencyBad}</Notice>}
    </>
  );
}

/** One row of a value card: `key` tells it from the others. */
interface ValueRow {
  key: string;
  label: string;
  value: string;
}

/** A row whose label differs from the others of its card. */
const labelled = (label: string, value: string): ValueRow => ({ key: label, label, value });

function ValueCard(props: { id: string; title: ReactNode; label?: string; rows: ValueRow[] }) {
  return (
    <Card id={props.id} title={props.title}>
      <Rows label={props.label}>
        {props.rows.map(({ key, label, value }) => (
          <Row key={key} label={label}>
            <span className="pick-row__value import__value">{value}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}

function PlanView({ plan, source }: { plan: ImportPlan; source: SourceId }) {
  const { currency: baseCurrency, state } = useImport().session.context;
  const c = plan.counts;
  const recurring =
    c.recurringBills > 0
      ? [labelled(s.recurringBills, String(c.recurringBills)), labelled(s.runs, String(c.runs))]
      : [];
  const counts = [
    labelled(t.common.expenses, String(c.expenses)),
    ...recurring,
    labelled(t.common.payments, String(c.settlements)),
    labelled(s.membersCreated, String(c.membersCreated)),
    labelled(s.membersMapped, String(c.membersMapped)),
    labelled(s.membersSkipped, String(c.membersSkipped)),
    labelled(s.rows, s.rowsValue(c.rows, c.skipped, c.rowErrors)),
    labelled(s.events, String(c.events)),
  ];
  if (plan.dateRange !== null) {
    const { from, to } = plan.dateRange;
    const day = shortDatesFor([from, to], todayOf(state));
    counts.push(labelled(s.dateRange, s.dateRangeValue(day(from), day(to))));
  }
  const nameOf = new Map(plan.members.map((m) => [m.memberId, m.name]));
  const actionOf = (m: ImportPlan['members'][number]) =>
    m.action === 'create'
      ? s.actionCreate
      : m.action === 'skip'
        ? s.actionSkip
        : s.actionMap(m.name ?? nameOf.get(m.memberId) ?? '');
  return (
    <>
      <p role="status" className={plan.ready ? 'notice notice--success' : 'notice notice--error'}>
        <CheckMark state={plan.ready ? 'ok' : 'bad'}>{plan.ready ? s.ready : s.notReady}</CheckMark>
      </p>
      <IssueList
        id="import-blockers"
        title={s.blockersTitle}
        about={s.blockersAbout}
        issues={plan.blockers}
        alert
      />
      <ValueCard
        id="import-step-title"
        title={<StepTitle>{s.countsTitle}</StepTitle>}
        label={s.countsLabel}
        rows={counts}
      />
      <Hint>{c.recurringBills > 0 && t.splitwise.repeats.checkAbout(c.expenses)}</Hint>
      <ValueCard
        id="import-members"
        title={t.common.members}
        label={s.membersLabel}
        rows={plan.members.map((m) => ({
          key: String(m.index),
          label: m.sourceName,
          value: actionOf(m),
        }))}
      />
      <p className="field__hint">{s.balanceAbout}</p>
      {plan.currencies.map((check) => (
        <CurrencyCard
          key={check.currency}
          check={check}
          baseCurrency={baseCurrency}
          fromRows={source === 'settleup'}
        />
      ))}
      {plan.baseBalances === null || plan.baseBalances.length === 0 ? null : (
        <>
          <ValueCard
            id="import-base"
            title={s.baseTitle(baseCurrency)}
            label={s.baseLabel(baseCurrency)}
            rows={plan.baseBalances.map((b) => ({
              key: b.memberId,
              label: nameOf.get(b.memberId) ?? '',
              value: formatSigned(b.amount, baseCurrency),
            }))}
          />
          <p className="field__hint">{s.baseNote}</p>
        </>
      )}
      <IssueList
        id="import-warnings"
        title={s.warningsTitle}
        about={s.warningsAbout}
        issues={plan.warnings}
        alert={false}
      />
      {plan.skipped.length === 0 ? null : (
        <ValueCard
          id="import-skipped"
          title={t.common.rowsLeftOut}
          rows={plan.skipped.slice(0, PREVIEW_LIST_LIMIT).map((row) => ({
            key: `${row.line}`,
            label: s.line(row.line, null),
            value: s.skippedReason[row.reason],
          }))}
        />
      )}
      <Hint>
        {plan.skipped.length > PREVIEW_LIST_LIMIT &&
          s.more(plan.skipped.length - PREVIEW_LIST_LIMIT)}
      </Hint>
    </>
  );
}
