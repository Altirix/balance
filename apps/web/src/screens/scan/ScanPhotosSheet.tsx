import { useState, type ComponentProps } from 'react';
import { useObjectUrl } from '../../components/useObjectUrl';
import { PhotosSheet } from '../../components/PhotosSheet';
import {
  addPhotos,
  removePhoto,
  retakePhoto,
  type ScanPhoto,
} from '../../features/scan/stitch/photos';
import { t } from '../../i18n';
import { maxPhotosOn, useScanScreen } from './scan-screen';
import { Notice } from '../../components/Notice';
import { ReceiptViewer } from '../receipt-pictures/ReceiptViewer';
import { Zoomable } from '../attachments/Zoomable';
import { useSize } from '../receipt-pictures/useViewer';

/** The receipt as the reader sees it: the sheet shows its views when it is here. */
type Reader = Omit<ComponentProps<typeof ReceiptViewer>, 'index' | 'onIndex' | 'onClose'>;

/**
 * Board ScanItemsPhotos. A change reads the receipt again on its path; after edits of the items,
 * it waits for a yes first.
 */
export function ScanPhotosSheet({ view }: { view?: Reader | undefined }) {
  const s = t.scan.stitch;
  const { flow, setPhotosOpen } = useScanScreen();
  const { session, snapshot, reader } = flow;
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
  const sheet = {
    index: at,
    onIndex: setIndex,
    confirm:
      pending === null ? undefined : (
        <EditsConfirm
          onYes={() => {
            setPending(null);
            pending();
          }}
          onNo={() => setPending(null)}
        />
      ),
    notice: (
      <>
        {photo.read?.kind === 'bad' ? <p className="field__hint">{s.couldNotRead}</p> : null}
        <p className="field__hint">{s.tip}</p>
        {list.photos.length >= max ? <p className="field__hint">{s.limit(max)}</p> : null}
        {toServer ? <p className="field__hint">{s.serverResend(reader.sentTo)}</p> : null}
      </>
    ),
    edit: {
      busy: false,
      full: list.photos.length >= max,
      onRetake: (file: File) => guard(() => change(retakePhoto(list, photo.id, file))),
      onRemove: () => guard(remove),
      onAdd: (files: File[]) =>
        guard(() => {
          const { list: next, dropped } = addPhotos(list, files, max);
          if (next.photos.length > list.photos.length) change(next, dropped);
        }),
    },
    onClose,
  };
  // The reader's views when its pictures match the photos, else the plain photos.
  if (view !== undefined && view.photos.length === list.photos.length) {
    return <ReceiptViewer {...view} {...sheet} />;
  }
  return (
    <PhotosSheet count={list.photos.length} {...sheet}>
      <PhotoPage key={photo.id} photo={photo} n={at + 1} count={list.photos.length} />
    </PhotosSheet>
  );
}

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

/** The photo, to zoom in place once its size is known. */
function PhotoPage({ photo, n, count }: { photo: ScanPhoto; n: number; count: number }) {
  const url = useObjectUrl(photo.file);
  const size = useSize(photo.file, null);
  const alt = t.pictures.viewer.counter(n, count);
  if (url === null) return null;
  if (size === null) return <img src={url} alt={alt} />;
  return <Zoomable url={url} width={size.width} height={size.height} alt={alt} />;
}
