import { t } from '../../i18n';
import type { ScanStage } from '../../features/scan/run';

interface ProgressViewProps {
  stage: ScanStage;
  onCancel: () => void;
}

/** The scan is running. An indeterminate bar and the stage in words. The member can cancel. */
export function ProgressView({ stage, onCancel }: ProgressViewProps) {
  const p = t.scan.progress;
  return (
    <section aria-labelledby="scan-title" className="scan">
      <h1 id="scan-title" tabIndex={-1}>
        {p.title}
      </h1>
      <div className="stack">
        <progress className="scan-progress" aria-label={p.label} />
        <p role="status" className="scan-stage">
          {p[stage]}
        </p>
        <p className="field__hint">{p.note}</p>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {p.cancel}
        </button>
      </div>
    </section>
  );
}
