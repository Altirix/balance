import { useMemo, useState } from 'react';
import { useLiveQuery } from '../../db/live';
import { useExpenseScreenContext } from '../../features/expenses/state';
import {
  PRINT_PATH,
  PRINT_QUERY,
  buildBalancesCsv,
  buildBackupZip,
  buildBudgetsCsv,
  buildExpensesCsv,
  downloadBytes,
  downloadText,
  exportFileName,
  exportJsonText,
} from '../../features/export';
import { todayOf } from '../../group/events';
import { RANGE_KEYS, isBackwards, rangeFor, type RangeKey } from '../../features/summary';
import {
  ActionRow,
  FieldRow,
  FilePickRow,
  InfoRow,
  NavRow,
  PickRow,
  RowGroup,
} from '../../components/Card';
import { getDb } from '../../db/schema';
import { DATA_FILE_ACCEPT, useOpenDataFile } from '../../features/data-file';
import { useIsDemoGroup } from '../../features/demo';
import { loadJob } from '../../features/import';
import {
  ArchiveIcon,
  CalendarIcon,
  DownloadIcon,
  FileIcon,
  InfoIcon,
  PrinterIcon,
  RestoreIcon,
  TableIcon,
  UploadIcon,
} from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { SPLITWISE_IMPORT_PATH } from '../../features/import/constants';
import { countWaiting } from '../../sync/waiting';
import { t } from '../../i18n';
import { HowSheet } from '../import/HowSheet';
import { FieldError } from '../../components/Notice';
import '../../styles/export.css';

const s = t.exportData.screen;

/**
 * Your data (F13, card-reuse sheet 04): the backup (ZIP with photos, or JSON) and its restore, the
 * import from another app, CSV downloads as rows, and the summary for print with its period.
 * The demo group (D36) has no import: that row says why instead.
 */
export function Export() {
  const ctx = useExpenseScreenContext();
  const [key, setKey] = useState<RangeKey>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [error, setError] = useState<string | null>(null);
  // The backup zip: photos fetched so far while it is made, then how many could not be had.
  const [zip, setZip] = useState<
    { name: 'working'; done: number; total: number } | { name: 'done'; missing: number } | null
  >(null);
  const groupId = ctx?.groupId;
  const waiting = useLiveQuery(
    async () => (groupId === undefined ? 0 : countWaiting(groupId)),
    [groupId],
    0,
  );

  // An import that did not finish goes on from the wizard (F13).
  const unfinished = useLiveQuery(
    async () => (groupId === undefined ? false : (await loadJob(groupId, getDb())) !== null),
    [groupId],
    false,
  );
  const demo = useIsDemoGroup();
  // Both rows open the file picker; the file's kind picks the restore or the import.
  const openFile = useOpenDataFile();
  const [how, setHow] = useState(false);

  const today = ctx ? todayOf(ctx.state) : '';
  const range = useMemo(() => rangeFor(key, today, custom), [key, today, custom]);
  const backwards = isBackwards(range);

  if (ctx === null) {
    return (
      <LoadingScreen
        title={t.common.yourData}
        backTo="/more"
        className="export-rows stack"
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

  function runZip(groupId: string) {
    setError(null);
    setZip({ name: 'working', done: 0, total: 0 });
    void (async () => {
      try {
        const backup = await buildBackupZip(groupId, {
          onProgress: (done, total) => setZip({ name: 'working', done, total }),
        });
        downloadBytes(backup.bytes, exportFileName(groupName, 'backup', today, 'zip'));
        setZip({ name: 'done', missing: backup.missing });
      } catch {
        setZip(null);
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
      <PageHeader title={t.common.yourData} backTo="/more" />
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}

      <RowGroup id="export-json-title" heading={s.backupTitle}>
        <li>
          <ActionRow
            label={s.zipDownload}
            sub={s.zipSub}
            name={s.zipDownload}
            Icon={ArchiveIcon}
            End={DownloadIcon}
            disabled={zip?.name === 'working'}
            onClick={() => runZip(ctx.groupId)}
          />
        </li>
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
          {demo ? (
            <InfoRow
              label={t.common.restoreABackup}
              sub={t.demo.refused.restore}
              Icon={RestoreIcon}
            />
          ) : (
            <FilePickRow
              name={t.common.restoreABackup}
              label={t.common.restoreABackup}
              sub={s.restoreSub}
              Icon={RestoreIcon}
              accept={DATA_FILE_ACCEPT}
              onFile={openFile}
            />
          )}
        </li>
      </RowGroup>
      {zip?.name === 'working' && zip.total > 0 ? (
        <p role="status" className="field__hint">
          {s.zipWorking(zip.done, zip.total)}
        </p>
      ) : null}
      {zip?.name === 'done' && zip.missing > 0 ? (
        <p role="status" className="notice notice--info">
          {s.zipMissing(zip.missing)}
        </p>
      ) : null}
      {waiting > 0 ? <p className="field__hint">{s.jsonWaiting(waiting)}</p> : null}

      <RowGroup id="export-import-title" heading={t.common.importFromAnotherApp}>
        <li>
          {demo ? (
            <InfoRow label={s.importRow} sub={t.demo.refused.import} Icon={UploadIcon} />
          ) : unfinished ? (
            // An import that did not finish goes on in the wizard, without a file.
            <NavRow
              to={SPLITWISE_IMPORT_PATH}
              label={t.splitwise.entry.continue}
              sub={t.splitwise.entry.unfinished}
              Icon={UploadIcon}
            />
          ) : (
            <FilePickRow
              name={s.importRow}
              label={s.importRow}
              sub={s.importSub}
              Icon={UploadIcon}
              accept={DATA_FILE_ACCEPT}
              onFile={openFile}
            />
          )}
        </li>
        {demo ? null : (
          <li>
            <ActionRow
              label={t.splitwise.file.howTitle}
              sub={t.splitwise.file.howSub}
              Icon={InfoIcon}
              onClick={() => setHow(true)}
            />
          </li>
        )}
      </RowGroup>
      {how ? <HowSheet onClose={() => setHow(false)} /> : null}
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

      <RowGroup id="export-pdf-title" heading={`${s.pdfTitle} · ${s.pdfFormat}`}>
        <li>
          <PickRow
            id="export-period"
            Icon={CalendarIcon}
            label={s.period}
            sub={s.periodSub}
            value={key}
            options={RANGE_KEYS}
            name={(k) => t.summary.ranges[k]}
            onChange={setKey}
          />
        </li>
        {key === 'custom'
          ? (['from', 'to'] as const).map((end) => (
              <li key={end}>
                <FieldRow label={<label htmlFor={`export-${end}`}>{t.common[end]}</label>}>
                  <input
                    id={`export-${end}`}
                    className="export__date"
                    type="date"
                    value={custom[end]}
                    aria-invalid={backwards}
                    onChange={(e) => setCustom({ ...custom, [end]: e.target.value })}
                  />
                </FieldRow>
              </li>
            ))
          : null}
        <li>
          <NavRow
            to={printTo}
            label={s.pdfOpen}
            sub={s.pdfOpenSub}
            Icon={PrinterIcon}
            disabled={backwards}
          />
        </li>
      </RowGroup>
      <FieldError>{backwards && t.summary.customBackwards}</FieldError>
    </section>
  );
}
