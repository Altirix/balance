import type { KeepChoices, ScanHandOff } from '../../features/scan/hand-off';
import type { ReviewState } from '../../features/scan/review';
import { scanKeepSummary } from '../../features/scan/save';
import { t } from '../../i18n';
import { ReceiptCard } from './ReceiptCard';
import { photosOffered, type ReviewPictures } from './scan-flow';
import { useScanScreen } from './scan-screen';
import type { usePhotoThumbs } from './usePhotoThumbs';

/** The Receipt card of the reading: how it was read, the photos, the compare, the keep switches. */
export function ScanReceiptCard({
  form,
  review,
  pictures,
  thumbs,
  openViewer,
  compare,
}: {
  form: ScanHandOff;
  review: ReviewState;
  /** Null in the demo group, which keeps no pictures. */
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
  /** Opens what the reader sees at this photo. */
  openViewer: (at: number) => void;
  compare: { toward: 'device' | 'server'; onStart: () => void } | undefined;
}) {
  const { flow, setPhotosOpen } = useScanScreen();
  const save = pictures?.save ?? null;
  const originals = pictures?.originals.length ?? 0;
  const hasStrips = (save?.strips ?? []).some((x) => x !== null);
  const { keep } = form;
  const { snapshot } = flow;
  const photoList = photosOffered(review, flow.reader.serverMax, snapshot.list, snapshot.pieces)
    ? {
        thumbs: snapshot.list.photos.map((p) => thumbs[p.id] ?? null),
        // The Photos sheet, offered while the photos can still change.
        onOpen: () => setPhotosOpen(true),
      }
    : undefined;
  const summary = scanKeepSummary(form, review, { save, originals: pictures?.originals ?? [] });
  const set = (change: Partial<KeepChoices>) =>
    flow.session.editForm((f) => ({ ...f, keep: { ...f.keep, ...change } }));
  return (
    <ReceiptCard
      source={!review.scanned ? 'hand' : review.source === 'server' ? 'server' : 'device'}
      sentTo={flow.reader.sentTo}
      photos={pictures?.viewer?.photos.length ?? 0}
      onPhotos={() => openViewer(0)}
      {...(photoList === undefined ? {} : { photoList })}
      {...(compare === undefined ? {} : { compare })}
      {...(!hasStrips && originals === 0
        ? {}
        : {
            keep: {
              on: hasStrips ? keep.keepPicture : keep.keepOriginals,
              hint: hasStrips ? t.pictures.keep.pictureHint : t.scan.review.keepPhotoHint,
              onChange: (on: boolean) =>
                set(
                  hasStrips
                    ? { keepPicture: on, ...(on ? {} : { keepOriginals: false }) }
                    : { keepOriginals: on },
                ),
            },
          })}
      {...(hasStrips && keep.keepPicture
        ? {
            more: {
              whole: keep.keepWhole,
              originals: originals > 0 ? keep.keepOriginals : null,
              cropped: summary.cropped,
              onChange: set,
            },
          }
        : {})}
    />
  );
}
