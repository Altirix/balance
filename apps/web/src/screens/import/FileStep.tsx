import { useState, type ChangeEvent } from 'react';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import {
  BYTES_PER_MEGABYTE,
  FILE_ACCEPT,
  readFileBytes,
  type ImportRunner,
  type LoadedFile,
} from '../../features/import';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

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
  const megabytes = Math.floor(MAX_IMPORT_FILE_BYTES / BYTES_PER_MEGABYTE);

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
      const bytes = await readFileBytes(file);
      const result = await runner.parse(bytes);
      if (!result.ok) {
        const where = s.where(result.error.line, result.error.column);
        setError(where === '' ? result.error.message : `${result.error.message}. ${where}`);
        return;
      }
      onLoaded({ name: file.name, size: file.size, sha256: result.sha256, file: result.file });
    } catch {
      setError(s.readFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p>{s.how}</p>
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
