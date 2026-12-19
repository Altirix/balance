import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import {
  YourData,
  buildBalancesCsv,
  buildBudgetsCsv,
  buildExpensesCsv,
  exportFileName,
  exportJsonText,
  printPathFor,
  useYourDataFacts,
  type YourDataView,
} from '../../features/export';
import { todayOf } from '../../group/events';
import { RANGE_KEYS, isBackwards, rangeFor } from '../../features/summary';
import {
  ActionRow,
  FieldRow,
  FilePickRow,
  InfoRow,
  NavRow,
  PickRow,
  RowGroup,
} from '../../components/Card';
import { DATA_FILE_ACCEPT, useOpenDataFile } from '../../features/data-file';
import { useIsDemoGroup } from '../../features/demo';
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
import { t } from '../../i18n';
import { useOwned, useView } from '../../state/view-store';
import { HowSheet } from '../import/HowSheet';
import { FieldError } from '../../components/Notice';
import '../../styles/export.css';

const s = t.exportData.screen;

/** What each part of the screen reads: the group, this visit, and the day. */
interface PartProps {
  ctx: ExpenseScreenContext;
  data: YourData;
  view: YourDataView;
  today: string;
}

/**
 * Your data (F13, card-reuse sheet 04): the backup (ZIP with photos, or JSON) and its restore, the
 * import from another app, CSV downloads as rows, and the summary for print with its period.
 * The demo group (D36) has no import: that row says why instead.
 */
export function Export() {
  const ctx = useExpenseScreenContext();
  const data = useOwned(() => new YourData());
  const view = useView(data);
  const facts = useYourDataFacts(ctx?.groupId);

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
  const part = { ctx, data, view, today: todayOf(ctx.state) };
  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      <PageHeader title={t.common.yourData} backTo="/more" />
      {view.failed ? (
        <p role="alert" className="field__error">
          {s.failed}
        </p>
      ) : null}
      <BackupRows {...part} waiting={facts.waiting} />
      <ImportRows data={data} how={view.how} unfinished={facts.unfinished} />
      <CsvRows {...part} />
      <PrintRows {...part} />
    </section>
  );
}

/** File name of a download of this group today. */
function fileName(
  ctx: ExpenseScreenContext,
  today: string,
  kind: string,
  ext: 'csv' | 'json' | 'zip',
) {
  return exportFileName(ctx.state.group?.data.name ?? '', kind, today, ext);
}

/** The backup as a zip or JSON, its restore, and how the zip is going. */
function BackupRows({ ctx, data, view, today, waiting }: PartProps & { waiting: number }) {
  const demo = useIsDemoGroup();
  // Both file rows open the file picker; the file's kind picks the restore or the import.
  const openFile = useOpenDataFile();
  const { zip } = view;
  return (
    <>
      <RowGroup id="export-json-title" heading={s.backupTitle}>
        <li>
          <ActionRow
            label={s.zipDownload}
            sub={s.zipSub}
            name={s.zipDownload}
            Icon={ArchiveIcon}
            End={DownloadIcon}
            disabled={zip?.name === 'working'}
            onClick={() => data.downloadZip(ctx.groupId, fileName(ctx, today, 'backup', 'zip'))}
          />
        </li>
        <li>
          <ActionRow
            label={s.jsonDownload}
            sub={s.jsonPhotos}
            name={s.jsonDownload}
            Icon={FileIcon}
            End={DownloadIcon}
            onClick={() =>
              data.download(() => exportJsonText(ctx.groupId), fileName(ctx, today, 'copy', 'json'))
            }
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
    </>
  );
}

interface ImportRowsProps {
  data: YourData;
  how: boolean;
  /** An import that did not finish goes on in the wizard, without a file. */
  unfinished: boolean;
}

/** The import from another app, or the way back into one that did not finish. */
function ImportRows({ data, how, unfinished }: ImportRowsProps) {
  const demo = useIsDemoGroup();
  const openFile = useOpenDataFile();
  return (
    <>
      <RowGroup id="export-import-title" heading={t.common.importFromAnotherApp}>
        <li>
          {demo ? (
            <InfoRow label={s.importRow} sub={t.demo.refused.import} Icon={UploadIcon} />
          ) : unfinished ? (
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
              onClick={() => data.showHow(true)}
            />
          </li>
        )}
      </RowGroup>
      {how ? <HowSheet onClose={() => data.showHow(false)} /> : null}
    </>
  );
}

/** The CSV downloads, one row each. */
function CsvRows({ ctx, data, today }: PartProps) {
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
    <RowGroup id="export-csv-title" heading={s.csvTitle}>
      {csv.map(({ kind, make, ...row }) => (
        <li key={kind}>
          <ActionRow
            {...row}
            Icon={TableIcon}
            End={DownloadIcon}
            onClick={() => data.download(make, fileName(ctx, today, kind, 'csv'))}
          />
        </li>
      ))}
    </RowGroup>
  );
}

/** The summary for print, with its period. */
function PrintRows({ data, view, today }: PartProps) {
  const { key, custom } = view;
  const range = rangeFor(key, today, custom);
  const backwards = isBackwards(range);
  return (
    <>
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
            onChange={data.setKey}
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
                    onChange={(e) => data.setCustom(end, e.target.value)}
                  />
                </FieldRow>
              </li>
            ))
          : null}
        <li>
          <NavRow
            to={printPathFor(range)}
            label={s.pdfOpen}
            sub={s.pdfOpenSub}
            Icon={PrinterIcon}
            disabled={backwards}
          />
        </li>
      </RowGroup>
      <FieldError>{backwards && t.summary.customBackwards}</FieldError>
    </>
  );
}
