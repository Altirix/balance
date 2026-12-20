import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';
import { ReceiptViewer, type ViewerLine } from '../receipt-pictures/ReceiptViewer';
import { type ReviewPictures, useScanScreen } from './scan-screen';
import { ScanPhotosSheet } from './ScanPhotosSheet';

/** The Photos sheet, what the reader sees, and "Clear the scanned receipt?" (ScanItemsClear). */
export function ScannedSheets(props: {
  viewer: ReviewPictures['viewer'];
  /** Open at this photo; null when closed. */
  viewerAt: number | null;
  setViewerAt: (at: number | null) => void;
  lines: ViewerLine[];
  /** How many items "Clear all" removes, and their total; null when closed. */
  clearing: { count: number; total: number | null; currency: string } | null;
  setClearing: (open: boolean) => void;
  setOpenId: (id: string) => void;
}) {
  const { flow, photosOpen, setPhotosOpen } = useScanScreen();
  const { viewer, viewerAt, clearing, setViewerAt } = props;
  const s = t.scan.scanned;
  return (
    <>
      {photosOpen ? (
        <ScanPhotosSheet onEnlarge={viewer === null ? undefined : setViewerAt} />
      ) : null}
      {viewer === null || viewerAt === null ? null : (
        <ReceiptViewer
          photos={viewer.photos}
          placements={viewer.placements}
          lines={props.lines}
          kind={viewer.kind}
          initialIndex={viewerAt}
          onLine={(id) => {
            setViewerAt(null);
            setPhotosOpen(false);
            props.setOpenId(id);
          }}
          onClose={() => setViewerAt(null)}
        />
      )}
      {clearing === null ? null : (
        <ConfirmSheet
          title={s.clearTitle}
          closeLabel={s.clearClose}
          name={s.title}
          meta={s.count(clearing.count)}
          {...(clearing.total === null
            ? {}
            : { amount: formatAmount(clearing.total, clearing.currency) })}
          yes={s.clearYes}
          yesIcon={<TrashIcon className="icon" />}
          failed={s.clearFailed}
          onYes={() => {
            flow.session.startOver();
            return Promise.resolve();
          }}
          onClose={() => props.setClearing(false)}
        >
          {s.clearBody}
        </ConfirmSheet>
      )}
    </>
  );
}
