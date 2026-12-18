import { useState } from 'react';
import { Card, FileRow, OpenRow, Rows, SelectRow } from '../../components/Card';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import {
  readFileBytes,
  type ImportRunner,
  type LoadedFile,
  type SourceId,
} from '../../features/import';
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

interface Props {
  runner: ImportRunner;
  /** A file was read and has no file-level problem. */
  onLoaded: (loaded: LoadedFile) => void;
  /** A file picked on Your data or dropped on the app: read at once, without this step. */
  handed?: File | null;
}

/**
 * Choose the file. A file handed from Your data or a drop is read at once, and this step shows
 * only when it cannot be (no file, unknown app, a file problem): then with the app choice.
 * The size limit is checked before the file is read. The bytes go to the
 * worker, which parses them (core `parseSplitwiseCsv`, strict UTF-8, hard limits). A file problem
 * shows the fixed message of the parser, never text from the file.
 */
export function FileStep({ runner, onLoaded, handed = null }: Props) {
  const [busy, setBusy] = useState(false);
  // While the handed file is read only the progress shows: a problem shows the step, a good file moves on.
  const [view, setView] = useState<'reading-handed' | 'step'>(
    handed === null ? 'step' : 'reading-handed',
  );
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<SourceId | 'auto'>('auto');
  const [how, setHow] = useState(false);
  const [bytes, setBytes] = useState<{ name: string; size: number; data: Uint8Array } | null>(null);
  const megabytes = Math.floor(MAX_IMPORT_FILE_BYTES / BYTES_PER_MEGABYTE);

  async function load(
    picked: { name: string; size: number; data: Uint8Array },
    source: SourceId | 'auto',
  ) {
    setBusy(true);
    setError(null);
    try {
      const result = await runner.parse(picked.data, source === 'auto' ? undefined : source);
      if (!result.ok) {
        if (result.unknownSource === true) {
          setError(s.unknownSource);
          return;
        }
        const where = s.where(result.error.line, result.error.column);
        setError(where === '' ? result.error.message : `${result.error.message}. ${where}`);
        return;
      }
      onLoaded({
        name: picked.name,
        size: picked.size,
        sha256: result.sha256,
        file: result.file,
        source: result.source,
      });
    } catch {
      setError(s.readFailed);
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File) {
    setError(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError(s.tooLarge(megabytes));
      return;
    }
    setBusy(true);
    try {
      const picked = { name: file.name, size: file.size, data: await readFileBytes(file) };
      setBytes(picked);
      await load(picked, choice);
    } catch {
      setError(s.readFailed);
      setBusy(false);
    }
  }

  useOnHandedFile((file) => onFile(file).finally(() => setView('step')));

  function onChoice(next: SourceId | 'auto') {
    setChoice(next);
    if (bytes !== null) void load(bytes, next);
  }

  if (view === 'reading-handed') {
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
            value={bytes?.name ?? s.choose}
            accept={FILE_ACCEPT}
            disabled={busy}
            onFile={(file) => void onFile(file)}
          />
          <SelectRow
            id="import-source"
            label={s.sourceLabel}
            value={choice}
            options={SOURCE_CHOICES}
            name={(o) => SOURCE_NAMES[o]}
            disabled={busy}
            onChange={onChoice}
          />
          <OpenRow label={s.howTitle} sub={s.howSub} onClick={() => setHow(true)} />
        </Rows>
      </Card>
      <p className="notice notice--info">{s.settleUpNote}</p>
      {busy ? (
        <p role="status" className="field__hint">
          {s.reading}
        </p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}
      {how ? <HowSheet onClose={() => setHow(false)} /> : null}
    </>
  );
}
