import { Card, OpenRow, Rows } from '../../components/Card';
import { SwitchRow } from '../../components/form/fields';
import type { KeepChoices, ScanHandOff } from '../../features/scan/hand-off';
import type { ReviewState } from '../../features/scan/review';
import { scanKeepSummary } from '../../features/scan/save';
import { t } from '../../i18n';
import { keyed, photosOffered, useScanScreen, type ReviewPictures } from './scan-screen';
import type { usePhotoThumbs } from './usePhotoThumbs';

/**
 * The Receipt card of a scan (board ScanItemsList): how it was read, the photos, the compare
 * with the other reader, and whether the photos are kept with the expense.
 */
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
  openViewer: (at: number) => void;
  compare: { toward: 'device' | 'server'; onStart: () => void } | undefined;
}) {
  const s = t.scan.scanned;
  const k = t.pictures.keep;
  const { flow, setPhotosOpen } = useScanScreen();
  const { snapshot, reader } = flow;
  const save = pictures?.save ?? null;
  const originals = pictures?.originals.length ?? 0;
  const hasStrips = (save?.strips ?? []).some((x) => x !== null);
  const photos = pictures?.viewer?.photos.length ?? 0;
  const { keep } = form;
  const set = (change: Partial<KeepChoices>) =>
    flow.session.editForm((f) => ({ ...f, keep: { ...f.keep, ...change } }));
  const keeps = hasStrips || originals > 0;
  // Typed by hand with nothing to see or keep: no card, only empty rows would show.
  if (photos === 0 && compare === undefined && !keeps) return null;
  const sentTo = reader.sentTo;
  const server = sentTo !== null ? s.readServerHosted(sentTo) : s.readServer;
  const read = !review.scanned ? s.readHand : review.source === 'server' ? server : s.readDevice;
  const thumbsOf = photosOffered(review, reader.serverMax, snapshot.list, snapshot.pieces)
    ? snapshot.list.photos.map((p) => thumbs[p.id] ?? null)
    : null;
  return (
    <Card id="scanned-receipt" title={s.receipt} count={read}>
      <Rows>
        {thumbsOf !== null ? (
          // The Photos sheet, offered while the photos can still change.
          <OpenRow
            label={s.photos}
            sub={s.photosSub(thumbsOf.length)}
            onClick={() => setPhotosOpen(true)}
            aside={<PhotoThumbs thumbs={thumbsOf} />}
          />
        ) : photos === 0 ? null : (
          <OpenRow label={s.photos} sub={s.photosSub(photos)} onClick={() => openViewer(0)} />
        )}
        {compare === undefined ? null : (
          <OpenRow
            label={compare.toward === 'server' ? s.compareServer : s.compareDevice}
            sub={s.compareSub}
            onClick={compare.onStart}
          />
        )}
        {keeps ? (
          <SwitchRow
            id="scanned-keep"
            label={t.scan.review.keepPhoto}
            sub={hasStrips ? k.pictureHint : t.scan.review.keepPhotoHint}
            checked={hasStrips ? keep.keepPicture : keep.keepOriginals}
            onChange={(on) =>
              set(
                hasStrips
                  ? { keepPicture: on, ...(on ? {} : { keepOriginals: false }) }
                  : { keepOriginals: on },
              )
            }
          />
        ) : null}
        {hasStrips && keep.keepPicture ? (
          <KeepMore
            keep={keep}
            cropped={
              scanKeepSummary(form, review, { save, originals: pictures?.originals ?? [] }).cropped
            }
            originals={originals > 0}
            set={set}
          />
        ) : null}
      </Rows>
    </Card>
  );
}

/** With the processed picture kept: the whole receipt and the original photos too. */
function KeepMore(props: {
  keep: KeepChoices;
  /** The kept picture is cut at the totals: the whole switch says so. */
  cropped: boolean;
  originals: boolean;
  set: (change: Partial<KeepChoices>) => void;
}) {
  const k = t.pictures.keep;
  const { keep, set } = props;
  return (
    <>
      <SwitchRow
        id="scanned-keep-whole"
        label={k.whole}
        sub={props.cropped || keep.keepWhole ? k.wholeHint : k.wholeNoTotals}
        checked={keep.keepWhole}
        onChange={(keepWhole) => set({ keepWhole })}
      />
      {props.originals ? (
        <SwitchRow
          id="scanned-keep-originals"
          label={k.originals}
          sub={k.originalsHint}
          checked={keep.keepOriginals}
          onChange={(keepOriginals) => set({ keepOriginals })}
        />
      ) : null}
    </>
  );
}

/** Up to three small pictures of the photos, in the Photos row (board ScanItemsList). */
function PhotoThumbs({ thumbs }: { thumbs: readonly (string | null)[] }) {
  return (
    <span className="receipt-thumbs" aria-hidden="true">
      {keyed(thumbs.slice(0, 3), (url) => url ?? 'none').map(({ key, item: url }) =>
        url === null ? (
          <span key={key} className="receipt-thumbs__thumb" />
        ) : (
          <img key={key} className="receipt-thumbs__thumb" src={url} alt="" />
        ),
      )}
    </span>
  );
}
