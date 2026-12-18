import { useState, type ReactNode } from 'react';
import { Row } from '../../components/Card';
import { ChevronRightIcon, CloseIcon, PlusIcon } from '../../components/icons';
import { formatAmount } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { partsOf } from '../../features/scan/combine';
import { t } from '../../i18n';
import { PLACES_CONTEXT } from '../../features/receipt-pictures/peek';
import { PlaceSwipe } from '../expenses/PlaceSwipe';

/**
 * Where a line was read (board ScanItemsCombine): its places in a PlaceSwipe, and for a line made
 * of several places the chips "× Not a X" (takes the place shown off) and "Split all N".
 */
export function ItemPlaces(props: {
  line: ItemLineDraft;
  peekOf: (place: ItemLineDraft, context?: number) => ReactNode;
  onSplitOff: (place: ItemLineDraft) => void;
  onSplitAll: () => void;
  /** Desktop: the place shown is kept by the screen, for the photo pane. */
  desk?: { at: number; onAt: (index: number) => void };
}) {
  const s = t.scan.scanned.places;
  const places = partsOf(props.line);
  const placeAt = (i: number) => places[i] ?? props.line;
  return (
    <PlaceSwipe
      count={places.length}
      peekAt={(i) => props.peekOf(placeAt(i), places.length > 1 ? PLACES_CONTEXT : undefined)}
      {...(props.desk === undefined
        ? {}
        : {
            at: props.desk.at,
            onAt: props.desk.onAt,
            arrows: { label: s.here, previous: s.previous, next: s.next },
          })}
      actions={(i) => (
        <div className="item-places__chips">
          <button
            type="button"
            className="flag-action"
            onClick={() => props.onSplitOff(placeAt(i))}
          >
            <CloseIcon className="icon" />
            {s.notA(props.line.name)}
          </button>
          <button type="button" className="flag-action" onClick={props.onSplitAll}>
            {s.splitAll(places.length)}
          </button>
        </div>
      )}
    />
  );
}

/**
 * "Combine with…" in the item's Details (board ScanItemsCombine): opens the other lines, each a
 * row with + that joins it into this one, for the same item read under another name or price.
 */
export function CombineRows(props: {
  line: ItemLineDraft;
  lines: readonly ItemLineDraft[];
  currency: string;
  onCombine: (other: ItemLineDraft) => void;
}) {
  const s = t.scan.scanned.places;
  const [open, setOpen] = useState(false);
  const others = props.lines.filter((l) => l.id !== props.line.id);
  if (others.length === 0) return null;
  const price = (line: ItemLineDraft) => {
    const read = parseAmountText(line.price, props.currency, { allowNegative: true });
    return read.ok ? formatAmount(read.amount, props.currency) : line.price;
  };
  return (
    <>
      <li className="split-line">
        <button
          type="button"
          className="item-places__combine"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {s.combine}
          <ChevronRightIcon className="icon" />
        </button>
      </li>
      {open
        ? others.map((other) => (
            <Row
              key={other.id}
              className="item-places__other"
              label={`${other.name || '—'} · ${price(other)}`}
            >
              <button
                type="button"
                className="icon-button"
                aria-label={s.combineWith(other.name, price(other))}
                onClick={() => props.onCombine(other)}
              >
                <PlusIcon className="icon" />
              </button>
            </Row>
          ))
        : null}
    </>
  );
}
