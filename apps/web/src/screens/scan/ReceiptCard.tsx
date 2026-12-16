import { Card, OpenRow, Rows } from '../../components/Card';
import { t } from '../../i18n';
import { SwitchRow } from '../expenses/fields';

interface ReceiptCardProps {
  /** Which reader read it: the card's name says so. */
  source: 'device' | 'server' | 'hand';
  /** The server reads with the hosted Claude API: the card names it. */
  hosted?: boolean;
  /** How many photos the scan holds; 0 hides the photos row. */
  photos: number;
  onPhotos: () => void;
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
  const server = props.hosted === true ? s.readServerHosted : s.readServer;
  const read = { device: s.readDevice, server, hand: s.readHand }[props.source];
  // Typed by hand with nothing to see or keep: no card, only empty rows would show.
  if (props.photos === 0 && props.compare === undefined && props.keep === undefined) return null;
  return (
    <Card id="scanned-receipt" title={s.receipt} count={read}>
      <Rows>
        {props.photos === 0 ? null : (
          <OpenRow
            label={props.photos === 1 ? s.photo : s.photos}
            sub={props.photos === 1 ? s.photoSub : s.photosSub(props.photos)}
            onClick={props.onPhotos}
          />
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
