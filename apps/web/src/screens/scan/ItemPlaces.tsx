import { useRef, useState, type ReactNode } from 'react';
import { Row } from '../../components/Card';
import { ChevronRightIcon, CloseIcon, PlusIcon } from '../../components/icons';
import { formatAmount } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { partsOf } from '../../features/scan/combine';
import { t } from '../../i18n';

/** A swipe this far (px) moves to the next or the previous place. */
const SWIPE = 40;

/**
 * Where a line was read (board ScanItemsCombine): the cut-out of one place, and for a line made of
 * several places, dots with "n of N on the receipt · swipe" and the chips "× Not a X" (takes this
 * place off) and "Split all N". Each dot shows its place, for those who do not swipe.
 */
export function ItemPlaces(props: {
  line: ItemLineDraft;
  peekOf: (place: ItemLineDraft) => ReactNode;
  onSplitOff: (place: ItemLineDraft) => void;
  onSplitAll: () => void;
}) {
  const s = t.scan.scanned.places;
  const places = partsOf(props.line);
  const [at, setAt] = useState(0);
  const from = useRef<number | null>(null);
  const index = Math.min(at, places.length - 1);
  const place = places[index] ?? props.line;
  const peek = props.peekOf(place);
  const go = (to: number) => setAt(Math.max(0, Math.min(places.length - 1, to)));
  return (
    <>
      {peek == null ? null : (
        <figure
          className="item-sheet__peek"
          aria-label={t.sheets.item.peek}
          onPointerDown={(e) => {
            from.current = e.clientX;
          }}
          onPointerUp={(e) => {
            const dx = e.clientX - (from.current ?? e.clientX);
            from.current = null;
            if (Math.abs(dx) >= SWIPE) go(index + (dx < 0 ? 1 : -1));
          }}
        >
          {peek}
        </figure>
      )}
      {places.length < 2 ? null : (
        <div className="item-places">
          <p className="item-places__where">
            <span className="item-places__dots">
              {places.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  className="item-places__dot"
                  aria-label={s.show(i + 1, places.length)}
                  aria-current={i === index ? 'true' : undefined}
                  onClick={() => go(i)}
                />
              ))}
            </span>
            <span aria-live="polite">{s.of(index + 1, places.length)}</span>
          </p>
          <div className="item-places__chips">
            <button type="button" className="flag-action" onClick={() => props.onSplitOff(place)}>
              <CloseIcon className="icon" />
              {s.notA(props.line.name)}
            </button>
            <button type="button" className="flag-action" onClick={props.onSplitAll}>
              {s.splitAll(places.length)}
            </button>
          </div>
        </div>
      )}
    </>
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
