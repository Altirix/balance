import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';
import { ReceiptViewer, type ViewerLine } from '../receipt-pictures/ReceiptViewer';
import type { ReviewPictures } from './scan-flow';
import { useScanScreen } from './scan-screen';
import { ScanPhotosSheet } from './ScanPhotosSheet';

/** "Clear all": how many items go, and what they add up to. */
export interface Clearing {
  count: number;
  total: number | null;
  currency: string;
}

/**
 * The sheets over the Scanned receipt, when open: the Photos sheet, what the reader sees (a tap
 * on the receipt or a photo), and "Clear the scanned receipt?" (board ScanItemsClear). A tap on
 * a line of the receipt opens its item.
 */
export function ScannedSheets(props: {
  viewer: ReviewPictures['viewer'];
  /** What the reader sees, open at this photo; null when closed. */
  viewerAt: number | null;
  setViewerAt: (at: number | null) => void;
  lines: ViewerLine[];
  /** The "Clear all" ask, or null when it is closed. */
  clearing: Clearing | null;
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
