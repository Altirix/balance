import { useState, type ChangeEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { Card, OpenRow, Row, Rows, SelectRow } from '../../components/Card';
import { useModal } from '../../components/useModal';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import {
  readFileBytes,
  type ImportRunner,
  type LoadedFile,
  type SourceId,
} from '../../features/import';
import { t } from '../../i18n';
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
}

/**
 * Step 1: choose the file. The size limit is checked before the file is read. The bytes go to the
 * worker, which parses them (core `parseSplitwiseCsv`, strict UTF-8, hard limits). A file problem
 * shows the fixed message of the parser, never text from the file.
 */
export function FileStep({ runner, onLoaded }: Props) {
  const [busy, setBusy] = useState(false);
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

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file === undefined) return;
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

  function onChoice(next: SourceId | 'auto') {
    setChoice(next);
    if (bytes !== null) void load(bytes, next);
  }

  return (
    <>
      <Card id="import-step-title" title={<StepTitle>{s.title}</StepTitle>}>
        <Rows>
          <Row
            label={<label htmlFor="splitwise-file">{s.label}</label>}
            sub={s.limit(megabytes)}
            className="file-row"
          >
            <span className="select-row__value" aria-hidden="true">
              {bytes?.name ?? s.choose} ›
            </span>
            <input
              id="splitwise-file"
              className="file-row__input"
              type="file"
              accept={FILE_ACCEPT}
              disabled={busy}
              onChange={(e) => void onFile(e)}
            />
          </Row>
          <SelectRow
            id="import-source"
            label={s.sourceLabel}
            value={choice}
            options={SOURCE_CHOICES}
            name={(o) => SOURCE_NAMES[o]}
            disabled={busy}
            onChange={onChoice}
          />
          <OpenRow id="import-how" label={s.howTitle} sub={s.howSub} onClick={() => setHow(true)} />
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

/** "How to get the file": where each app exports its CSV, and what the import does with it. */
function HowSheet({ onClose }: { onClose: () => void }) {
  const { rootRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId="import-how-title"
      title={s.howTitle}
      closeLabel={t.common.close}
      onClose={onClose}
    >
      <p>{t.splitwise.intro}</p>
      <p>{s.how}</p>
    </BottomSheet>
  );
}
