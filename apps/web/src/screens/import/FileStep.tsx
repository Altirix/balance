import { useState, type ChangeEvent } from 'react';
import { Field } from '../../components/Field';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import {
  readFileBytes,
  type ImportRunner,
  type LoadedFile,
  type SourceId,
} from '../../features/import';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

/** Bytes in one megabyte, for the size line. */
const BYTES_PER_MEGABYTE = 1024 * 1024;

/** MIME types and extensions that the file picker offers. */
const FILE_ACCEPT = '.csv,text/csv';

const s = t.splitwise.file;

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
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p>{s.how}</p>
      <p className="notice notice--info">{s.settleUpNote}</p>
      <div className="field">
        <label className="field__label" htmlFor="splitwise-file">
          {s.label}
        </label>
        <input
          id="splitwise-file"
          className="input"
          type="file"
          accept={FILE_ACCEPT}
          disabled={busy}
          onChange={(e) => void onFile(e)}
        />
        <p className="field__hint">{s.limit(megabytes)}</p>
      </div>
      <Field id="import-source" label={s.sourceLabel}>
        {(aria) => (
          <select
            id="import-source"
            className="input"
            value={choice}
            disabled={busy}
            onChange={(e) => onChoice(e.target.value as SourceId | 'auto')}
            {...aria}
          >
            <option value="auto">{s.sourceAuto}</option>
            <option value="splitwise">{s.sourceSplitwise}</option>
            <option value="settleup">{s.sourceSettleUp}</option>
          </select>
        )}
      </Field>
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
    </section>
  );
}
