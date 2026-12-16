import { useEffect, useState, type ReactNode } from 'react';
import type {
  CurrencyCheck,
  ImportIssue,
  ImportPlan,
  BlockerCode,
  WarningCode,
} from '@balance/core';
import { type ImportFile, type ImportRunner, type PlanInput } from '../../features/import';
import { formatSigned } from '../../features/currency/format';
import { Card, Row, Rows } from '../../components/Card';
import { StepTitle } from './StepHeading';
import { t } from '../../i18n';

/** Most warnings, blockers, and left out rows that the preview lists. The rest is counted. */
const PREVIEW_LIST_LIMIT = 100;

const s = t.splitwise.preview;

interface Props {
  runner: ImportRunner;
  file: ImportFile;
  /** Inputs of the plan. A new object means a new plan. */
  input: PlanInput | null;
  baseCurrency: string;
  /** Called with the plan whenever one is ready, and with null while a new one is made. */
  onPlan: (plan: ImportPlan | null) => void;
  plan: ImportPlan | null;
  /** True when the plan is over the batch byte cap. Import stays off and a message shows. */
  tooLarge?: boolean;
}

/**
 * Step 4: the preview. `planSplitwiseImport` runs in the worker. The screen shows counts, the date
 * range, one balance card for each currency (the balance that the import creates, the file's value
 * under it, and a text mark that is not colour only), warnings, left out rows, and blockers with
 * their line numbers. Every text from the file is a plain text child.
 */
export function PreviewStep({
  runner,
  file,
  input,
  baseCurrency,
  onPlan,
  plan,
  tooLarge = false,
}: Props) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (input === null) return;
    let live = true;
    onPlan(null);
    setFailed(false);
    runner
      .plan(file, input)
      .then((made) => {
        if (live) onPlan(made);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
    // `onPlan` is stable for the screen; a new `input` is the only reason to plan again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onPlan` is stable, see above
  }, [runner, file, input]);

  return (
    <>
      <p className="field__hint">{s.nothingSaved}</p>
      {failed ? (
        <p role="alert" className="field__error">
          {s.failed}
        </p>
      ) : plan === null ? (
        <p role="status" className="field__hint">
          {s.working}
        </p>
      ) : (
        <>
          {tooLarge ? (
            <p role="alert" className="field__error">
              {s.tooLarge}
            </p>
          ) : null}
          <PlanView plan={plan} baseCurrency={baseCurrency} source={input?.source ?? 'splitwise'} />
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
          {issues.slice(0, PREVIEW_LIST_LIMIT).map((issue, i) => (
            <Row
              key={i}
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
      <span aria-hidden="true">{ok ? s.matchMarkYes : s.matchMarkNo}</span>{' '}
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
      {check.matches ? null : <p className="notice notice--warning">{s.currencyBad}</p>}
    </>
  );
}

/** A card of label and value rows. */
function ValueCard(props: {
  id: string;
  title: ReactNode;
  label?: string;
  rows: [string, string][];
}) {
  return (
    <Card id={props.id} title={props.title}>
      <Rows label={props.label}>
        {props.rows.map(([label, value], i) => (
          <Row key={i} label={label}>
            <span className="pick-row__value import__value">{value}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}

function PlanView({
  plan,
  baseCurrency,
  source,
}: {
  plan: ImportPlan;
  baseCurrency: string;
  source: string;
}) {
  const c = plan.counts;
  const counts: [string, string][] = [
    [t.common.expenses, String(c.expenses)],
    [t.common.payments, String(c.settlements)],
    [s.membersCreated, String(c.membersCreated)],
    [s.membersMapped, String(c.membersMapped)],
    [s.membersSkipped, String(c.membersSkipped)],
    [s.rows, s.rowsValue(c.rows, c.skipped, c.rowErrors)],
    [s.events, String(c.events)],
  ];
  if (plan.dateRange !== null) {
    counts.push([s.dateRange, s.dateRangeValue(plan.dateRange.from, plan.dateRange.to)]);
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
        <span aria-hidden="true">{plan.ready ? s.matchMarkYes : s.matchMarkNo}</span>{' '}
        {plan.ready ? s.ready : s.notReady}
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
      <ValueCard
        id="import-members"
        title={t.common.members}
        label={s.membersLabel}
        rows={plan.members.map((m) => [m.sourceName, actionOf(m)])}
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
            rows={plan.baseBalances.map((b) => [
              nameOf.get(b.memberId) ?? '',
              formatSigned(b.amount, baseCurrency),
            ])}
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
          rows={plan.skipped
            .slice(0, PREVIEW_LIST_LIMIT)
            .map((row) => [s.line(row.line, null), s.skippedReason[row.reason]])}
        />
      )}
      {plan.skipped.length > PREVIEW_LIST_LIMIT ? (
        <p className="field__hint">{s.more(plan.skipped.length - PREVIEW_LIST_LIMIT)}</p>
      ) : null}
    </>
  );
}
