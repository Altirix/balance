import { inBackground } from '../../app/background';
import { Card, FileRow, OpenRow, Rows, SelectRow } from '../../components/Card';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import { useImport, type FileProblem, type SourceId } from '../../features/import';
import { t } from '../../i18n';
import { useOnHandedFile } from '../../features/data-file';
import { HowSheet } from './HowSheet';
import { StepTitle } from './StepHeading';

/** Bytes in one megabyte, for the size line. */
const BYTES_PER_MEGABYTE = 1024 * 1024;

/** MIME types and extensions that the file picker offers. */
const FILE_ACCEPT = '.csv,text/csv';

const s = t.splitwise.file;

const SOURCE_CHOICES = ['auto', 'splitwise', 'settleup'] as const;
const SOURCE_NAMES: Record<SourceId | 'auto', string> = {
  auto: s.sourceAuto,
  splitwise: s.sourceSplitwise,
  settleup: s.sourceSettleUp,
};

/** What a file problem says. A parse problem shows the fixed message of the parser. */
function problemText(problem: FileProblem, megabytes: number): string {
  switch (problem.kind) {
    case 'too-large':
      return s.tooLarge(megabytes);
    case 'unreadable':
      return s.readFailed;
    case 'unknown-source':
      return s.unknownSource;
    case 'parse': {
      const where = s.where(problem.line, problem.column);
      return where === '' ? problem.message : `${problem.message}. ${where}`;
    }
  }
}

/**
 * Choose the file. A file handed from Your data or a drop is read at once, and this step shows
 * only when it cannot be (no file, unknown app, a file problem): then with the app choice.
 * The size limit is checked before the file is read. The bytes go to the
 * worker, which parses them (core `parseSplitwiseCsv`, strict UTF-8, hard limits). A file problem
 * shows the fixed message of the parser, never text from the file.
 */
export function FileStep() {
  const { session, view } = useImport();
  const { picked, source, busy, problem, howOpen } = view.file;
  const megabytes = Math.floor(MAX_IMPORT_FILE_BYTES / BYTES_PER_MEGABYTE);
  const reading = useOnHandedFile((file) => session.readHanded(file));

  // While the handed file is read only the progress shows: a problem shows the step, a good file moves on.
  if (reading !== null || view.file.readingHanded) {
    return (
      <p role="status" className="field__hint">
        {s.reading}
      </p>
    );
  }

  return (
    <>
      <Card id="import-step-title" title={<StepTitle>{s.title}</StepTitle>}>
        <Rows>
          <FileRow
            id="splitwise-file"
            label={s.label}
            sub={s.limit(megabytes)}
            value={picked?.name ?? s.choose}
            accept={FILE_ACCEPT}
            disabled={busy}
            onFile={(file) => inBackground(session.pickFile(file))}
          />
          <SelectRow
            id="import-source"
            label={s.sourceLabel}
            value={source}
            options={SOURCE_CHOICES}
            name={(o) => SOURCE_NAMES[o]}
            disabled={busy}
            onChange={(next) => inBackground(session.chooseSource(next))}
          />
          <OpenRow label={s.howTitle} sub={s.howSub} onClick={() => session.showHow(true)} />
        </Rows>
      </Card>
      {busy ? (
        <p role="status" className="field__hint">
          {s.reading}
        </p>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="field__error">
          {problemText(problem, megabytes)}
        </p>
      )}
      {howOpen ? <HowSheet onClose={() => session.showHow(false)} /> : null}
    </>
  );
}
