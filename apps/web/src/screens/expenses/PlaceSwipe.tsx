import { useRef, useState, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '../../components/icons';
import { t } from '../../i18n';
import '../../styles/item-sheet.css';

/** A swipe this far (px) moves to the next or the previous place. */
const SWIPE = 40;

/**
 * The cut-out of one place where an item was read, for its item sheet (board ScanItemsCombine).
 * With several places: swipe the cut-out, or tap a dot, to see each; "n of N on the receipt ·
 * swipe" says which. `actions` adds the chips under it for the place shown (the scan's
 * "Not a X" and "Split all"); a saved expense has none.
 */
export function PlaceSwipe(props: {
  count: number;
  peekAt: (index: number) => ReactNode;
  actions?: (index: number) => ReactNode;
  /** The place shown, when the screen keeps it (desktop: the photo pane follows it). */
  at?: number;
  onAt?: (index: number) => void;
  /** Desktop (board ScanItemsDeskItem): ‹ n of N › in place of the cut-out and its dots. */
  arrows?: { label: (n: number, all: number) => string; previous: string; next: string };
}) {
  const s = t.sheets.item.places;
  const [own, setOwn] = useState(0);
  const from = useRef<number | null>(null);
  const index = Math.max(0, Math.min(props.at ?? own, props.count - 1));
  const peek = props.arrows === undefined ? props.peekAt(index) : null;
  const go = (to: number) => {
    const next = Math.max(0, Math.min(props.count - 1, to));
    setOwn(next);
    props.onAt?.(next);
  };
  return (
    <>
      {peek == null ? null : (
        <figure
          className="item-sheet__peek"
          aria-label={t.sheets.item.peek}
          onPointerDown={(e) => {
            from.current = e.clientX;
            // A mouse drag keeps reporting here even when it leaves the cut-out.
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerUp={(e) => {
            const dx = e.clientX - (from.current ?? e.clientX);
            from.current = null;
            if (Math.abs(dx) >= SWIPE) go(index + (dx < 0 ? 1 : -1));
          }}
          onPointerCancel={() => {
            from.current = null;
          }}
          // A mouse drag on the picture would start the browser's own image drag, which ends the
          // pointer events before the swipe is seen (the person, on Windows: cannot swipe).
          onDragStart={(e) => e.preventDefault()}
        >
          {peek}
        </figure>
      )}
      {props.count < 2 ? null : (
        <div className="item-places">
          {props.arrows !== undefined ? (
            <p className="item-places__where">
              <button
                type="button"
                className="icon-button"
                aria-label={props.arrows.previous}
                disabled={index === 0}
                onClick={() => go(index - 1)}
              >
                <ChevronLeftIcon className="icon" />
              </button>
              <span aria-live="polite">{props.arrows.label(index + 1, props.count)}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={props.arrows.next}
                disabled={index === props.count - 1}
                onClick={() => go(index + 1)}
              >
                <ChevronRightIcon className="icon" />
              </button>
            </p>
          ) : (
            <p className="item-places__where">
              <span className="item-places__dots">
                {Array.from({ length: props.count }, (_, i) => (
                  <button
                    key={i}
                    type="button"
                    className="item-places__dot"
                    aria-label={s.show(i + 1, props.count)}
                    aria-current={i === index ? 'true' : undefined}
                    onClick={() => go(i)}
                  />
                ))}
              </span>
              <span aria-live="polite">{s.of(index + 1, props.count)}</span>
            </p>
          )}
          {props.actions?.(index)}
        </div>
      )}
    </>
  );
}
