import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import type { PageAt } from '../../features/scan/pdf/read';
import type { DeviceStage } from '../../features/scan/stitch/read-page';
import { readerDownloadMb } from '../../features/scan/ocr/device';
import type { ScanStage } from '../../features/scan/run';
import { ProgressBar } from '../../components/ProgressBar';
import { focusTitle } from './scan-screen';

interface ProgressViewProps {
  stage: ScanStage | DeviceStage;
  path?: 'device' | 'server';
  share?: number | null;
  /** 1-based; null for one photo. The page while a PDF is read. */
  photo?: PageAt | null;
  /** On the server path. More than 1 changes the words of two stages. */
  photos?: number;
  onCancel: () => void;
}

const isPage = (stage: ScanStage | DeviceStage) =>
  stage === 'page_reading' || stage === 'page_drawing';

function stageText(
  stage: ScanStage | DeviceStage,
  percent: number,
  photos: number,
  { index, count }: PageAt,
): string {
  const p = t.scan.progress;
  if (photos > 1 && stage === 'preparing') return p.preparingMany(photos);
  if (photos > 1 && stage === 'uploading') return p.uploadingMany(photos);
  switch (stage) {
    case 'download':
      return p.download(readerDownloadMb(), percent);
    case 'reading':
      return p.reading(percent);
    case 'page_reading':
      return p.pageReading(index, count);
    case 'page_drawing':
      return p.pageDrawing(index, count);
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
        {photo !== null && photo.count > 1 && !isPage(stage) ? (
          <p role="status" className="scan-stage" data-testid="scan-photo-progress">
            {p.photo(photo.index, photo.count)}
          </p>
        ) : null}
        <p role="status" className="scan-stage" data-stage={stage}>
          {stageText(stage, percent ?? 0, photos, photo ?? { index: 1, count: 1 })}
        </p>
        <p className="field__hint">{path === 'device' ? p.noteDevice : p.note}</p>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {p.cancel}
        </button>
      </div>
    </section>
  );
}
