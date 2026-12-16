import { useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n';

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
}) {
  const s = t.sheets.item.places;
  const [at, setAt] = useState(0);
  const from = useRef<number | null>(null);
  const index = Math.max(0, Math.min(at, props.count - 1));
  const peek = props.peekAt(index);
  const go = (to: number) => setAt(Math.max(0, Math.min(props.count - 1, to)));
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
      {props.count < 2 ? null : (
        <div className="item-places">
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
          {props.actions?.(index)}
        </div>
      )}
    </>
  );
}
