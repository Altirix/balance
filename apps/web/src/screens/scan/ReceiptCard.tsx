import { Card, OpenRow, Rows } from '../../components/Card';
import { t } from '../../i18n';
import { SwitchRow } from '../../components/form/fields';
import { keyed } from './keyed';

interface ReceiptCardProps {
  /** Which reader read it: the card's name says so. */
  source: 'device' | 'server' | 'hand';
  /** Where the server sent the photos on to: the card names it. */
  sentTo?: string | null;
  /** How many photos the scan holds; 0 hides the Photos row. */
  photos: number;
  /** Opens what the reader sees, when the photos can no longer change (no Photos sheet). */
  onPhotos: () => void;
  /** The photos still in memory, to retake, remove or add one (the Photos sheet, where a tap
   * on the picture opens what the reader sees); undefined: the row opens the viewer itself. */
  photoList?: { thumbs: readonly (string | null)[]; onOpen: () => void };
  /** Read it again with the other reader, or undefined when there is none to offer. */
  compare?: { toward: 'device' | 'server'; onStart: () => void };
  /** The keep switch, or undefined when no photo can be kept (the demo group). */
  keep?: { on: boolean; hint: string; onChange: (on: boolean) => void };
  /** With the processed picture kept: the whole receipt and the original photos too. */
  more?: {
    whole: boolean;
    /** Null when no original photo is in memory. */
    originals: boolean | null;
    /** The kept picture is cut at the totals: the whole switch says so. */
    cropped: boolean;
    onChange: (change: { keepWhole?: boolean; keepOriginals?: boolean }) => void;
  };
}

/**
 * The Receipt card of a scan (board ScanItemsList): how it was read, the photos, the compare
 * with the other reader, and whether the photos are kept with the expense.
 */
export function ReceiptCard(props: ReceiptCardProps) {
  const s = t.scan.scanned;
  const sentTo = props.sentTo ?? null;
  const server = sentTo !== null ? s.readServerHosted(sentTo) : s.readServer;
  const read = { device: s.readDevice, server, hand: s.readHand }[props.source];
  // Typed by hand with nothing to see or keep: no card, only empty rows would show.
  if (props.photos === 0 && props.compare === undefined && props.keep === undefined) return null;
  return (
    <Card id="scanned-receipt" title={s.receipt} count={read}>
      <Rows>
        {props.photoList !== undefined ? (
          <OpenRow
            label={s.photos}
            sub={s.photosSub(props.photoList.thumbs.length)}
            onClick={props.photoList.onOpen}
            aside={<PhotoThumbs thumbs={props.photoList.thumbs} />}
          />
        ) : props.photos === 0 ? null : (
          <OpenRow label={s.photos} sub={s.photosSub(props.photos)} onClick={props.onPhotos} />
        )}
        {props.compare === undefined ? null : (
          <OpenRow
            label={props.compare.toward === 'server' ? s.compareServer : s.compareDevice}
            sub={s.compareSub}
            onClick={props.compare.onStart}
          />
        )}
        {props.keep === undefined ? null : (
          <SwitchRow
            id="scanned-keep"
            label={t.scan.review.keepPhoto}
            sub={props.keep.hint}
            checked={props.keep.on}
            onChange={props.keep.onChange}
          />
        )}
        {props.more === undefined ? null : <KeepMore {...props.more} />}
      </Rows>
    </Card>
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

function KeepMore({ whole, originals, cropped, onChange }: NonNullable<ReceiptCardProps['more']>) {
  const k = t.pictures.keep;
  return (
    <>
      <SwitchRow
        id="scanned-keep-whole"
        label={k.whole}
        sub={cropped || whole ? k.wholeHint : k.wholeNoTotals}
        checked={whole}
        onChange={(keepWhole) => onChange({ keepWhole })}
      />
      {originals === null ? null : (
        <SwitchRow
          id="scanned-keep-originals"
          label={k.originals}
          sub={k.originalsHint}
          checked={originals}
          onChange={(keepOriginals) => onChange({ keepOriginals })}
        />
      )}
    </>
  );
}
