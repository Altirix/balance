import type { ScanProviderId } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import type { DeviceStage } from '../../features/scan/ocr/run';
import { readerDownloadMb } from '../../features/scan/ocr/reader-state';
import type { ScanStage } from '../../features/scan/run';

interface ProgressViewProps {
  stage: ScanStage | DeviceStage;
  /** `device` for the on-device reader, else the server scan. */
  path?: 'device' | 'server';
  /** Share from 0 to 1 of the download or the reading, when known. */
  share?: number | null;
  /** Which photo of several is being read (1-based), or null for one photo. */
  photo?: { index: number; count: number } | null;
  /** Photos of this scan on the server path. More than 1 changes the words of two stages. */
  photos?: number;
  /** Who reads on the server path. */
  provider?: ScanProviderId | undefined;
  onCancel: () => void;
}

function stageText(stage: ScanStage | DeviceStage, percent: number | null, photos = 1): string {
  const p = t.scan.progress;
  if (photos > 1 && stage === 'preparing') return p.preparingMany(photos);
  if (photos > 1 && stage === 'uploading') return p.uploadingMany(photos);
  switch (stage) {
    case 'download':
      return p.download(readerDownloadMb(), percent);
    case 'reading':
      return p.reading(percent);
    case 'loading':
      return p.loading;
    default:
      return p[stage];
  }
}

/** The scan is running. A bar and the stage in words. The member can cancel. */
export function ProgressView({
  stage,
  path = 'server',
  share = null,
  photo = null,
  photos = 1,
  provider,
  onCancel,
}: ProgressViewProps) {
  const p = t.scan.progress;
  const percent = share === null ? null : Math.round(share * 100);
  return (
    <section aria-labelledby="scan-title" className="scan">
      <PageHeader title={p.title} titleId="scan-title" titleFocusable />
      <div className="stack">
        {percent === null ? (
          <progress className="scan-progress" aria-label={p.label} />
        ) : (
          <progress className="scan-progress" aria-label={p.label} max={100} value={percent} />
        )}
        {photo !== null && photo.count > 1 ? (
          <p role="status" className="scan-stage" data-testid="scan-photo-progress">
            {p.photo(photo.index, photo.count)}
          </p>
        ) : null}
        <p role="status" className="scan-stage" data-stage={stage}>
          {stageText(stage, percent, photos)}
        </p>
        <p className="field__hint">
          {path === 'device' ? p.noteDevice : provider === 'anthropic' ? p.noteHosted : p.note}
        </p>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {p.cancel}
        </button>
      </div>
    </section>
  );
}
