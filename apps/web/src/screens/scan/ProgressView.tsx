import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import type { DeviceStage } from '../../features/scan/stitch/read-page';
import { readerDownloadMb } from '../../features/scan/ocr/device';
import type { ScanStage } from '../../features/scan/run';
import { ProgressBar } from '../../components/ProgressBar';
import { focusTitle } from './scan-screen';

interface ProgressViewProps {
  stage: ScanStage | DeviceStage;
  path?: 'device' | 'server';
  share?: number | null;
  /** 1-based; null for one photo. */
  photo?: { index: number; count: number } | null;
  /** On the server path. More than 1 changes the words of two stages. */
  photos?: number;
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

export function ProgressView({
  stage,
  path = 'server',
  share = null,
  photo = null,
  photos = 1,
  onCancel,
}: ProgressViewProps) {
  const p = t.scan.progress;
  const percent = share === null ? null : Math.round(share * 100);
  return (
    <section aria-labelledby="scan-title" className="stack">
      <PageHeader title={p.title} titleId="scan-title" titleRef={focusTitle} titleFocusable />
      <div className="stack">
        <ProgressBar label={p.label} value={percent ?? undefined} />
        {photo !== null && photo.count > 1 ? (
          <p role="status" className="scan-stage" data-testid="scan-photo-progress">
            {p.photo(photo.index, photo.count)}
          </p>
        ) : null}
        <p role="status" className="scan-stage" data-stage={stage}>
          {stageText(stage, percent, photos)}
        </p>
        <p className="field__hint">{path === 'device' ? p.noteDevice : p.note}</p>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {p.cancel}
        </button>
      </div>
    </section>
  );
}
