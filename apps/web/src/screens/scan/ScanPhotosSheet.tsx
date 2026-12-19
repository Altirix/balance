import { useEffect, useState } from 'react';
import { PhotosSheet } from '../../components/PhotosSheet';
import {
  addPhotos,
  removePhoto,
  retakePhoto,
  type ScanPhoto,
} from '../../features/scan/stitch/photos';
import { t } from '../../i18n';
import { maxPhotosOn } from './scan-flow';
import { useScanScreen } from './scan-screen';
import { Notice } from '../../components/Notice';

/**
 * The photos of a scan in the shared Photos sheet (board ScanItemsPhotos): one photo per page,
 * a tap on it opens what the reader sees, then Retake photo N, Remove and Add a photo. A change reads the receipt again on its path. When the
 * member edited the items, it waits for a yes first, as the old photo list did.
 */
export function ScanPhotosSheet({
  onEnlarge,
}: {
  /** A tap on the photo: what the reader sees, from this photo. Absent: nothing to show yet. */
  onEnlarge?: ((index: number) => void) | undefined;
}) {
  const s = t.scan.stitch;
  const { flow, setPhotosOpen } = useScanScreen();
  const { session, snapshot, reader } = flow;
  // The sheet opens on the Scanned receipt, so there is a review.
  const source = snapshot.review?.source ?? 'device';
  const onClose = () => setPhotosOpen(false);
  const { list } = snapshot;
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const toServer = source === 'server';
  const max = maxPhotosOn(source, reader.serverMax);
  const change = toServer ? session.send : session.stitch;
  const photo = list.photos[Math.min(index, list.photos.length - 1)];
  if (photo === undefined) return null;
  const at = list.photos.indexOf(photo);
  const guard = (action: () => void) => {
    if (snapshot.edited) setPending(() => action);
    else action();
  };
  const remove = () => {
    const next = removePhoto(list, photo.id);
    if (next.photos.length === 0) {
      onClose();
      session.startOver();
      return;
    }
    setIndex(Math.min(at, next.photos.length - 1));
    change(next);
  };
  return (
    <PhotosSheet
      count={list.photos.length}
      index={at}
      onIndex={setIndex}
      confirm={
        pending === null ? undefined : (
          <EditsConfirm
            onYes={() => {
              setPending(null);
              pending();
            }}
            onNo={() => setPending(null)}
          />
        )
      }
      notice={
        <>
          {photo.read?.kind === 'bad' ? <p className="field__hint">{s.couldNotRead}</p> : null}
          <p className="field__hint">{s.tip}</p>
          {list.photos.length >= max ? <p className="field__hint">{s.limit(max)}</p> : null}
          {toServer ? <p className="field__hint">{s.serverResend(reader.sentTo)}</p> : null}
        </>
      }
      edit={{
        busy: false,
        full: list.photos.length >= max,
        onRetake: (file) => guard(() => change(retakePhoto(list, photo.id, file))),
        onRemove: () => guard(remove),
        onAdd: (files) =>
          guard(() => {
            const { list: next, dropped } = addPhotos(list, files, max);
            if (next.photos.length > list.photos.length) change(next, dropped);
          }),
      }}
      onEnlarge={onEnlarge === undefined ? undefined : () => onEnlarge(at)}
      onClose={onClose}
    >
      <PhotoPage key={photo.id} photo={photo} n={at + 1} count={list.photos.length} />
    </PhotosSheet>
  );
}

/** "Reading again replaces your edits" with Read again and Keep my edits, in place of the buttons. */
function EditsConfirm({ onYes, onNo }: { onYes: () => void; onNo: () => void }) {
  const s = t.scan.stitch;
  return (
    <div className="stack" data-testid="scan-photos-confirm">
      <Notice role="alert">{s.editsWarning}</Notice>
      <button type="button" className="button button--block" onClick={onYes}>
        {s.editsConfirm}
      </button>
      <button type="button" className="button button--secondary button--block" onClick={onNo}>
        {t.common.keepMyEdits}
      </button>
    </div>
  );
}

/** The whole photo as it was taken, from memory. */
function PhotoPage({ photo, n, count }: { photo: ScanPhoto; n: number; count: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = URL.createObjectURL(photo.file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [photo.file]);
  return url === null ? null : <img src={url} alt={t.pictures.viewer.counter(n, count)} />;
}
