import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/schema';
import { useExpenseScreenContext } from '../../features/expenses/state';
import {
  CSV_MIME,
  IMPORT_PATH,
  JSON_INDENT,
  JSON_MIME,
  PRINT_PATH,
  PRINT_QUERY,
  buildBalancesCsv,
  buildBudgetsCsv,
  buildExpensesCsv,
  buildExportFile,
  downloadText,
  exportFileName,
  loadExportInput,
} from '../../features/export';
import { todayOf } from '../../features/settlements/actions';
import { isBackwards, rangeFor, type RangeKey } from '../../features/summary';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { PeriodControl } from '../../components/PeriodControl';
import { SPLITWISE_IMPORT_PATH } from '../../features/import/constants';
import { countWaiting } from '../../sync/outbox';
import { t } from '../../i18n';
import '../../styles/export.css';

/** Export screen (F13): CSV, summary for print, JSON full copy, and a link to restore a file. */
export function Export() {
  const ctx = useExpenseScreenContext();
  const s = t.exportData.screen;
  const [key, setKey] = useState<RangeKey>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [error, setError] = useState<string | null>(null);
  const groupId = ctx?.groupId;
  const waiting = useLiveQuery(
    async () => (groupId === undefined ? 0 : countWaiting(getDb(), groupId)),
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
        downloadText(
          text,
          exportFileName(groupName, kind, today, ext),
          ext === 'csv' ? CSV_MIME : JSON_MIME,
        );
      } catch {
        setError(s.failed);
      }
    })();
  }

  const query = new URLSearchParams();
  if (range.from !== null) query.set(PRINT_QUERY.from, range.from);
  if (range.to !== null) query.set(PRINT_QUERY.to, range.to);
  const printTo = query.size > 0 ? `${PRINT_PATH}?${query}` : PRINT_PATH;

  return (
    <section aria-labelledby="screen-title" className="export stack">
      <PageHeader
        title={t.common.exportAndImport}
        backTo="/more/settings"
        backLabel={t.common.backToSettings}
      />
      <p className="field__hint">{s.intro}</p>
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}

      <section aria-labelledby="export-csv-title" className="stack">
        <h2 id="export-csv-title">{s.csvTitle}</h2>
        <p className="field__hint">{s.csvAbout}</p>
        <div className="button-row">
          <button
            type="button"
            className="button"
            onClick={() => run(() => buildExpensesCsv(ctx.state).text, 'expenses', 'csv')}
          >
            {s.csvExpenses}
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => run(() => buildBalancesCsv(ctx.state).text, 'balances', 'csv')}
          >
            {s.csvBalances}
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => run(() => buildBudgetsCsv(ctx.state, today).text, 'budgets', 'csv')}
          >
            {s.csvBudgets}
          </button>
        </div>
      </section>

      <section aria-labelledby="export-pdf-title" className="stack">
        <h2 id="export-pdf-title">{s.pdfTitle}</h2>
        <p className="field__hint">{s.pdfAbout}</p>
        <PeriodControl value={key} label={s.rangeLabel} onChange={setKey} />
        {key === 'custom' ? (
          <div className="export__custom">
            <label className="field">
              <span className="field__label">{t.common.from}</span>
              <input
                className="input"
                type="date"
                value={custom.from}
                aria-invalid={backwards}
                onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field__label">{t.common.to}</span>
              <input
                className="input"
                type="date"
                value={custom.to}
                aria-invalid={backwards}
                onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              />
            </label>
          </div>
        ) : null}
        {backwards ? (
          <p role="alert" className="field__error">
            {t.summary.customBackwards}
          </p>
        ) : null}
        <p>
          {backwards ? (
            <span className="button" aria-disabled="true">
              {s.pdfOpen}
            </span>
          ) : (
            <Link className="button" to={printTo}>
              {s.pdfOpen}
            </Link>
          )}
        </p>
      </section>

      <section aria-labelledby="export-json-title" className="stack">
        <h2 id="export-json-title">{s.jsonTitle}</h2>
        <p className="field__hint">{s.jsonAbout}</p>
        <p className="notice notice--info">{s.jsonPhotos}</p>
        {waiting > 0 ? <p className="field__hint">{s.jsonWaiting(waiting)}</p> : null}
        <p>
          <button
            type="button"
            className="button"
            onClick={() =>
              run(
                async () =>
                  JSON.stringify(
                    buildExportFile(await loadExportInput(ctx.groupId)),
                    null,
                    JSON_INDENT,
                  ),
                'copy',
                'json',
              )
            }
          >
            {s.jsonDownload}
          </button>
        </p>
      </section>

      <section aria-labelledby="export-import-title" className="stack">
        <h2 id="export-import-title">{t.common.restoreFromAFile}</h2>
        <p className="field__hint">{s.importAbout}</p>
        <p>
          <Link className="button button--secondary" to={IMPORT_PATH}>
            {t.common.restoreAGroup}
          </Link>
        </p>
      </section>
      <section aria-labelledby="export-splitwise-title" className="stack">
        <h2 id="export-splitwise-title">{t.common.importFromAnotherApp}</h2>
        <p className="field__hint">{t.splitwise.link.fromExportAbout}</p>
        <p>
          <Link className="button button--secondary" to={SPLITWISE_IMPORT_PATH}>
            {t.common.importFromAnotherApp}
          </Link>
        </p>
      </section>
    </section>
  );
}
