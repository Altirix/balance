import { useEffect, useState } from 'react';
import type {
  CurrencyCheck,
  ImportIssue,
  ImportPlan,
  BlockerCode,
  WarningCode,
} from '@balance/core';
import {
  PREVIEW_LIST_LIMIT,
  type ImportFile,
  type ImportRunner,
  type PlanInput,
} from '../../features/import';
import { formatSigned } from '../../features/currency/format';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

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
 * range, one balance table for each currency (total row of the file against the balance that the
 * import creates, with a text mark that is not colour only), warnings, left out rows, and
 * blockers with their line numbers. Every text from the file is a plain text child.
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
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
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
    </section>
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

function IssueList({
  title,
  about,
  issues,
  id,
  alert,
}: {
  title: string;
  about: string;
  issues: readonly ImportIssue<BlockerCode | WarningCode>[];
  id: string;
  alert: boolean;
}) {
  if (issues.length === 0) return null;
  return (
    <section aria-labelledby={id} className="stack">
      <h3 id={id}>{title}</h3>
      <p className="field__hint">{about}</p>
      <ul className="import__issues" {...(alert ? { role: 'alert' } : {})}>
        {issues.slice(0, PREVIEW_LIST_LIMIT).map((issue, i) => (
          <li key={i}>
            {issue.line === null ? null : (
              <strong className="import__line">{s.line(issue.line, issue.column)}: </strong>
            )}
            <span>{issueText(issue)}</span>
          </li>
        ))}
      </ul>
      {issues.length > PREVIEW_LIST_LIMIT ? (
        <p className="field__hint">{s.more(issues.length - PREVIEW_LIST_LIMIT)}</p>
      ) : null}
    </section>
  );
}

function MatchMark({ ok, noTotal }: { ok: boolean; noTotal: boolean }) {
  const text = noTotal ? s.matchNoTotal : ok ? s.matchYes : s.matchNo;
  return (
    <span className={`import-match ${ok ? 'import-match--yes' : 'import-match--no'}`}>
      <span aria-hidden="true" className="import-match__mark">
        {ok ? s.matchMarkYes : s.matchMarkNo}
      </span>{' '}
      {text}
    </span>
  );
}

function CurrencyTable({
  check,
  baseCurrency,
  fromRows,
}: {
  check: CurrencyCheck;
  baseCurrency: string;
  fromRows: boolean;
}) {
  const headingId = `import-currency-${check.currency}`;
  return (
    <section aria-labelledby={headingId} className="stack">
      <h4 id={headingId}>
        {s.currencyHeading(check.currency, check.rate, baseCurrency, check.isBase)}
      </h4>
      <TableScroll label={s.balanceLabel(check.currency)}>
        <table className="import__table">
          <caption className="sr-only">{s.balanceLabel(check.currency)}</caption>
          <thead>
            <tr>
              <th scope="col">{t.common.member}</th>
              <th scope="col" className="import__num">
                {fromRows ? s.colRowsBalance : s.colTotalRow}
              </th>
              <th scope="col" className="import__num">
                {s.colImported}
              </th>
              <th scope="col">{s.colMatch}</th>
            </tr>
          </thead>
          <tbody>
            {check.members.map((m) => (
              <tr key={m.index}>
                <th scope="row" className="import__name">
                  {m.name}
                </th>
                <td className="import__num">
                  {fromRows
                    ? formatSigned(m.columnSum, check.currency)
                    : m.totalRow === null
                      ? '-'
                      : formatSigned(m.totalRow, check.currency)}
                </td>
                <td className="import__num">{formatSigned(m.imported, check.currency)}</td>
                <td>
                  <MatchMark ok={m.matches} noTotal={!fromRows && m.totalRow === null} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className={`notice ${check.matches ? 'notice--success' : 'notice--warning'}`}>
        {check.matches ? s.currencyOk : s.currencyBad}
      </p>
    </section>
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
  const counts: [string, number][] = [
    [s.rows, c.rows],
    [t.common.expenses, c.expenses],
    [t.common.payments, c.settlements],
    [s.skipped, c.skipped],
    [s.rowErrors, c.rowErrors],
    [s.membersCreated, c.membersCreated],
    [s.membersMapped, c.membersMapped],
    [s.membersSkipped, c.membersSkipped],
    [s.events, c.events],
  ];
  const nameOf = new Map(plan.members.map((m) => [m.memberId, m.name]));
  return (
    <>
      <p
        role="status"
        className={plan.ready ? 'import__verdict' : 'import__verdict import__verdict--no'}
      >
        <span aria-hidden="true" className="import-match__mark">
          {plan.ready ? s.matchMarkYes : s.matchMarkNo}
        </span>{' '}
        {plan.ready ? s.ready : s.notReady}
      </p>

      <IssueList
        id="import-blockers"
        title={s.blockersTitle}
        about={s.blockersAbout}
        issues={plan.blockers}
        alert
      />

      <section aria-labelledby="import-counts" className="stack">
        <h3 id="import-counts">{s.countsTitle}</h3>
        <TableScroll label={s.countsLabel}>
          <table className="import__table">
            <caption className="sr-only">{s.countsLabel}</caption>
            <tbody>
              {counts.map(([label, value]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td className="import__num">{value}</td>
                </tr>
              ))}
              {plan.dateRange === null ? null : (
                <tr>
                  <th scope="row">{s.dateRange}</th>
                  <td className="import__num">
                    {s.dateRangeValue(plan.dateRange.from, plan.dateRange.to)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
      </section>

      <section aria-labelledby="import-members" className="stack">
        <h3 id="import-members">{t.common.members}</h3>
        <TableScroll label={s.membersLabel}>
          <table className="import__table">
            <caption className="sr-only">{s.membersLabel}</caption>
            <thead>
              <tr>
                <th scope="col">{t.common.inTheFile}</th>
                <th scope="col">{t.common.inThisGroup}</th>
              </tr>
            </thead>
            <tbody>
              {plan.members.map((m) => (
                <tr key={m.index}>
                  <th scope="row" className="import__name">
                    {m.sourceName}
                  </th>
                  <td className="import__name">
                    {m.action === 'create'
                      ? s.actionCreate
                      : m.action === 'skip'
                        ? s.actionSkip
                        : s.actionMap(m.name ?? nameOf.get(m.memberId) ?? '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </section>

      <section aria-labelledby="import-balances" className="stack">
        <h3 id="import-balances">{t.common.balances}</h3>
        <p className="field__hint">{s.balanceAbout}</p>
        {plan.currencies.map((check) => (
          <CurrencyTable
            key={check.currency}
            check={check}
            baseCurrency={baseCurrency}
            fromRows={source === 'settleup'}
          />
        ))}
      </section>

      {plan.baseBalances === null || plan.baseBalances.length === 0 ? null : (
        <section aria-labelledby="import-base" className="stack">
          <h3 id="import-base">{s.baseTitle(baseCurrency)}</h3>
          <TableScroll label={s.baseLabel(baseCurrency)}>
            <table className="import__table">
              <caption className="sr-only">{s.baseLabel(baseCurrency)}</caption>
              <thead>
                <tr>
                  <th scope="col">{t.common.member}</th>
                  <th scope="col" className="import__num">
                    {s.colImported}
                  </th>
                </tr>
              </thead>
              <tbody>
                {plan.baseBalances.map((b) => (
                  <tr key={b.memberId}>
                    <th scope="row" className="import__name">
                      {nameOf.get(b.memberId) ?? ''}
                    </th>
                    <td className="import__num">{formatSigned(b.amount, baseCurrency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <p className="field__hint">{s.baseNote}</p>
        </section>
      )}

      <IssueList
        id="import-warnings"
        title={s.warningsTitle}
        about={s.warningsAbout}
        issues={plan.warnings}
        alert={false}
      />

      {plan.skipped.length === 0 ? null : (
        <section aria-labelledby="import-skipped" className="stack">
          <h3 id="import-skipped">{t.common.rowsLeftOut}</h3>
          <TableScroll label={t.common.rowsLeftOut}>
            <table className="import__table">
              <caption className="sr-only">{t.common.rowsLeftOut}</caption>
              <thead>
                <tr>
                  <th scope="col">{s.lineLabel}</th>
                  <th scope="col">{t.common.rowsLeftOut}</th>
                </tr>
              </thead>
              <tbody>
                {plan.skipped.slice(0, PREVIEW_LIST_LIMIT).map((row) => (
                  <tr key={row.line}>
                    <th scope="row">{row.line}</th>
                    <td>{s.skippedReason[row.reason]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {plan.skipped.length > PREVIEW_LIST_LIMIT ? (
            <p className="field__hint">{s.more(plan.skipped.length - PREVIEW_LIST_LIMIT)}</p>
          ) : null}
        </section>
      )}
    </>
  );
}
