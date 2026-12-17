import { Card, FileRow, Rows } from '../../components/Card';
import { t } from '../../i18n';

interface PickStepProps {
  /** What the restore does, under the file card. */
  intro: string;
  checking: boolean;
  error: string | null;
  onFile: (file: File) => Promise<void>;
}

/** Pick the file, with the check running and the refusal. */
export function PickStep({ intro, checking, error, onFile }: PickStepProps) {
  const s = t.exportData.import;
  return (
    <>
      <Card id="restore-file-title" title={s.fileTitle}>
        <Rows>
          <FileRow
            id="import-file"
            label={s.fileLabel}
            sub={s.fileSub}
            value={s.choose}
            accept=".zip,.json,application/zip,application/json"
            disabled={checking}
            onFile={(file) => void onFile(file)}
          />
        </Rows>
      </Card>
      <p>{intro}</p>
      <p className="notice notice--info">{s.photosNote}</p>
      {checking ? (
        <p role="status" className="field__hint">
          {s.checking}
        </p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}
    </>
  );
}
