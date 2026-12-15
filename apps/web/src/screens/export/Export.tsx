import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from '../../db/live';
import { useExpenseScreenContext } from '../../features/expenses/state';
import {
  IMPORT_PATH,
  PRINT_PATH,
  PRINT_QUERY,
  buildBalancesCsv,
  buildBudgetsCsv,
  buildExpensesCsv,
  downloadText,
  exportFileName,
  exportJsonText,
} from '../../features/export';
import { todayOf } from '../../group/events';
import { RANGE_KEYS, isBackwards, rangeFor, type RangeKey } from '../../features/summary';
import { ActionRow, Card, NavRow, OpenRow, Row, Rows, SelectRow } from '../../components/Card';
import { DownloadIcon, FileIcon, RestoreIcon, TableIcon, UploadIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { SPLITWISE_IMPORT_PATH } from '../../features/import/constants';
import { countWaiting } from '../../group/local';
import { t } from '../../i18n';
import '../../styles/export.css';

const s = t.exportData.screen;

/** A list of More-style rows under a mono eyebrow (board More). */
function RowGroup({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <section className="more__section" aria-labelledby={id}>
      <h2 id={id} className="more__heading">
        {heading}
      </h2>
      <ul className="more__list">{children}</ul>
    </section>
  );
}

/**
 * Export screen (F13, card-reuse sheet 04): CSV downloads as rows, the summary for print as a
 * card with its period, the JSON full copy and restore, and the import from another app.
 */
export function Export() {
  const ctx = useExpenseScreenContext();
  const [key, setKey] = useState<RangeKey>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [error, setError] = useState<string | null>(null);
  const groupId = ctx?.groupId;
  const waiting = useLiveQuery(
    async () => (groupId === undefined ? 0 : countWaiting(groupId)),
    [groupId],
    0,
  );

  const today = ctx ? todayOf(ctx.state) : '';
  const range = useMemo(() => rangeFor(key, today, custom), [key, today, custom]);
  const backwards = isBackwards(range);

  if (ctx === null) {
    return (
      <LoadingScreen
        title={t.common.exportAndImport}
        backTo="/more/settings"
        backLabel={t.common.backToSettings}
        className="export stack"
        text={s.loading}
      />
    );
  }
  const groupName = ctx.state.group?.data.name ?? '';

  function run(make: () => string | Promise<string>, kind: string, ext: 'csv' | 'json') {
    setError(null);
    void (async () => {
      try {
        const text = await make();
        downloadText(text, exportFileName(groupName, kind, today, ext));
      } catch {
        setError(s.failed);
      }
    })();
  }

  const query = new URLSearchParams();
  if (range.from !== null) query.set(PRINT_QUERY.from, range.from);
  if (range.to !== null) query.set(PRINT_QUERY.to, range.to);
  const printTo = query.size > 0 ? `${PRINT_PATH}?${query}` : PRINT_PATH;
  const csv = [
    {
      kind: 'expenses',
      label: s.csvExpenses,
      sub: s.csvExpensesSub,
      name: s.csvExpensesName,
      make: () => buildExpensesCsv(ctx.state).text,
    },
    {
      kind: 'balances',
      label: s.csvBalances,
      name: s.csvBalancesName,
      make: () => buildBalancesCsv(ctx.state).text,
    },
    {
      kind: 'budgets',
      label: s.csvBudgets,
      sub: s.csvBudgetsSub,
      name: s.csvBudgetsName,
      make: () => buildBudgetsCsv(ctx.state, today).text,
    },
  ];
  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      <PageHeader
        title={t.common.exportAndImport}
        backTo="/more/settings"
        backLabel={t.common.backToSettings}
      />
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}

      <RowGroup id="export-csv-title" heading={s.csvTitle}>
        {csv.map(({ kind, make, ...row }) => (
          <li key={kind}>
            <ActionRow
              {...row}
              Icon={TableIcon}
              End={DownloadIcon}
              onClick={() => run(make, kind, 'csv')}
            />
          </li>
        ))}
      </RowGroup>

      <Card id="export-pdf-title" title={s.pdfTitle} count={s.pdfFormat}>
        <Rows>
          <SelectRow
            id="export-period"
            label={s.period}
            sub={s.periodSub}
            value={key}
            options={RANGE_KEYS}
            name={(k) => t.summary.ranges[k]}
            onChange={setKey}
          />
          {key === 'custom'
            ? (['from', 'to'] as const).map((end) => (
                <Row key={end} label={<label htmlFor={`export-${end}`}>{t.common[end]}</label>}>
                  <input
                    id={`export-${end}`}
                    className="export__date"
                    type="date"
                    value={custom[end]}
                    aria-invalid={backwards}
                    onChange={(e) => setCustom({ ...custom, [end]: e.target.value })}
                  />
                </Row>
              ))
            : null}
          <OpenRow
            id="export-open"
            label={s.pdfOpen}
            sub={s.pdfOpenSub}
            to={printTo}
            disabled={backwards}
          />
        </Rows>
      </Card>
      {backwards ? (
        <p role="alert" className="field__error">
          {t.summary.customBackwards}
        </p>
      ) : null}

      <RowGroup id="export-json-title" heading={s.jsonTitle}>
        <li>
          <ActionRow
            label={s.jsonDownload}
            sub={s.jsonPhotos}
            name={s.jsonDownload}
            Icon={FileIcon}
            End={DownloadIcon}
            onClick={() => run(() => exportJsonText(ctx.groupId), 'copy', 'json')}
          />
        </li>
        <li>
          <NavRow
            to={IMPORT_PATH}
            label={t.common.restoreAGroup}
            sub={s.restoreSub}
            Icon={RestoreIcon}
          />
        </li>
      </RowGroup>
      {waiting > 0 ? <p className="field__hint">{s.jsonWaiting(waiting)}</p> : null}

      <RowGroup id="export-other-title" heading={s.otherApps}>
        <li>
          <NavRow
            to={SPLITWISE_IMPORT_PATH}
            label={t.common.importFromAnotherApp}
            sub={t.screens.more.importOtherSub}
            Icon={UploadIcon}
          />
        </li>
      </RowGroup>
    </section>
  );
}
