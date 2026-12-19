import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { NormBox } from '@balance/receipt-reader';
import { t } from '../../i18n';
import { holdPicture, pictureBitmap, tokenOf } from '../../features/receipt-pictures/bitmap';
import { releaseCanvas } from '../../features/scan/canvas';
import {
  boxInCrop,
  boxText,
  peekRect,
  peekSide,
  type PeekPicture,
} from '../../features/receipt-pictures/peek';
import '../../styles/receipt-pictures.css';

/*
 * The peek of one receipt line (02 Architecture 13.5): a magnified crop of the processed receipt
 * picture at the place the line was read, with the line's box drawn and the rest dimmed. Drawn on
 * a canvas, so the strict style policy holds (no style attribute; the size of the canvas is set
 * through its own width and height attributes, and the place of the panel through CSS classes).
 */

/** Press time on touch before the peek opens. Shorter taps pin it open instead. */
export const PEEK_HOLD_MS = 250;
/** Height the panel needs, in CSS pixels, to open on one side of the row. */
const PEEK_NEEDED_PX = 200;
/** Width in canvas pixels of the drawing (sharp on a phone screen of twice the density). */
const CANVAS_WIDTH = 720;

/** What is drawn: the picture (or why there is none) and the boxes of the line. */
export interface PeekTarget {
  /** The picture; `loading` while a stored picture comes in; null when it is not available. */
  picture: PeekPicture | 'loading' | null;
  /** 0-based index of the picture (photo of the scan, or kept picture of the expense). */
  index: number;
  box: NormBox;
  coupon?: NormBox;
  /** Context above and below, as a share of the line's height: more for an item's places. */
  context?: number | undefined;
}

/** The crop drawn on a canvas. Used in the peek panel and beside the two readings of a mark. */
export function PeekCanvas({ target }: { target: PeekTarget }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'drawing' | 'ready' | 'unavailable'>('drawing');
  const { picture, box, coupon, context } = target;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || picture === null || picture === 'loading') return;
    let live = true;
    setState('drawing');
    // Held while drawn: the decode stays for the next peek of the same picture only while the
    // screen also holds it, and is closed when the last holder lets go.
    const release = holdPicture(picture.image);
    const draw = (bitmap: ImageBitmap | null) => {
      if (!live) return;
      const ctx = bitmap === null ? null : canvas.getContext('2d');
      if (bitmap === null || ctx === null) {
        setState('unavailable');
        return;
      }
      // The decoded size wins over the stated one (a stored picture may have been resized).
      const width = bitmap.width;
      const height = bitmap.height;
      const crop = peekRect(box, coupon, width, height, context);
      const scale = CANVAS_WIDTH / crop.w;
      canvas.width = CANVAS_WIDTH;
      canvas.height = Math.max(1, Math.round(crop.h * scale));
      ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
      const boxes = [box, ...(coupon === undefined ? [] : [coupon])].map((b) =>
        boxInCrop(b, crop, width, height, scale),
      );
      // Dim all but the line.
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width, canvas.height);
      for (const b of boxes) ctx.rect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fill('evenodd');
      ctx.lineWidth = 4;
      ctx.strokeStyle = tokenOf(canvas, '--color-focus', '#0b63ce');
      for (const b of boxes) ctx.strokeRect(b.x, b.y, b.w, b.h);
      setState('ready');
    };
    pictureBitmap(picture.image).then(draw, () => draw(null));
    return () => {
      live = false;
      release();
      // The pixels of the crop go now, not at the next garbage collection. A new draw sizes the
      // canvas again.
      releaseCanvas(canvas);
    };
  }, [picture, box, coupon, context]);

  if (picture === 'loading') {
    return (
      <p className="line-peek__note" role="status">
        {t.pictures.peek.loading}
      </p>
    );
  }
  if (picture === null) {
    return <p className="line-peek__note">{t.pictures.peek.unavailable}</p>;
  }
  return (
    <>
      <canvas
        ref={canvasRef}
        className="line-peek__canvas"
        role="img"
        aria-label={t.pictures.peek.alt}
        data-testid="line-peek-canvas"
        data-state={state}
        data-picture={target.index}
        data-box={boxText(box)}
        width={CANVAS_WIDTH}
        height={1}
      />
      {state === 'unavailable' ? (
        <p className="line-peek__note">{t.pictures.peek.unavailable}</p>
      ) : null}
    </>
  );
}

interface LinePeekProps {
  target: PeekTarget;
  /**
   * An element whose press and hold also opens the peek (a row that cannot be edited). The handle
   * stays the way for a keyboard and a screen reader.
   */
  holdTarget?: RefObject<HTMLElement | null>;
}

type Open = 'closed' | 'peek' | 'pinned';

/**
 * The magnifier handle of a line and its panel. Touch: press and hold to peek, let go to close.
 * Mouse: hover to peek. A tap, a click, Enter, or Space pins it open; Escape or a second tap
 * closes it. The panel opens above or below the row, never under the finger.
 */
export function LinePeek({ target, holdTarget }: LinePeekProps) {
  const popId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | null>(null);
  const held = useRef(false);
  const [open, setOpen] = useState<Open>('closed');
  const [side, setSide] = useState<'above' | 'below'>('above');
  const p = t.pictures.peek;

  const place = useCallback(() => {
    const row = rootRef.current?.closest('.line-peek-row') ?? rootRef.current;
    if (row === null || row === undefined) return;
    const rect = row.getBoundingClientRect();
    setSide(peekSide(rect.top, rect.bottom, window.innerHeight, PEEK_NEEDED_PX));
  }, []);

  const show = useCallback(
    (how: Open) => {
      place();
      setOpen(how);
    },
    [place],
  );

  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const pressStart = useCallback(() => {
    held.current = false;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      held.current = true;
      show(open === 'pinned' ? 'pinned' : 'peek');
    }, PEEK_HOLD_MS);
  }, [open, show]);

  const pressEnd = useCallback(() => {
    stopTimer();
    if (held.current) setOpen((o) => (o === 'peek' ? 'closed' : o));
  }, []);

  // Escape closes a pinned peek from anywhere, and focus goes back to the handle.
  useEffect(() => {
    if (open === 'closed') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen('closed');
      handleRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Press and hold on the row itself.
  useEffect(() => {
    const row = holdTarget?.current;
    if (row === null || row === undefined) return;
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      pressStart();
    };
    const up = () => pressEnd();
    const menu = (event: Event) => {
      if (held.current) event.preventDefault();
    };
    row.addEventListener('pointerdown', down);
    row.addEventListener('pointerup', up);
    row.addEventListener('pointercancel', up);
    row.addEventListener('pointerleave', up);
    row.addEventListener('contextmenu', menu);
    return () => {
      row.removeEventListener('pointerdown', down);
      row.removeEventListener('pointerup', up);
      row.removeEventListener('pointercancel', up);
      row.removeEventListener('pointerleave', up);
      row.removeEventListener('contextmenu', menu);
    };
  }, [holdTarget, pressStart, pressEnd]);

  useEffect(() => stopTimer, []);

  return (
    <div className="line-peek" ref={rootRef}>
      <button
        ref={handleRef}
        type="button"
        className="line-peek__handle"
        aria-label={p.handle}
        aria-expanded={open !== 'closed'}
        aria-controls={open === 'closed' ? undefined : popId}
        data-testid="line-peek-handle"
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return;
          pressStart();
        }}
        onPointerUp={(event) => {
          if (event.pointerType === 'mouse') return;
          pressEnd();
        }}
        onPointerCancel={pressEnd}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse' && open === 'closed') show('peek');
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') {
            setOpen((o) => (o === 'peek' ? 'closed' : o));
          } else pressEnd();
        }}
        onContextMenu={(event) => event.preventDefault()}
        onClick={() => {
          if (held.current) {
            // The press was a hold: its release already closed the peek.
            held.current = false;
            return;
          }
          if (open === 'pinned') setOpen('closed');
          else show('pinned');
        }}
      >
        <svg className="line-peek__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
          <line x1="14.5" y1="14.5" x2="20" y2="20" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      </button>
      {open === 'closed' ? null : (
        <div
          id={popId}
          className={`line-peek__pop line-peek__pop--${side}`}
          data-testid="line-peek"
          data-side={side}
          data-open={open}
        >
          <PeekCanvas target={target} />
        </div>
      )}
    </div>
  );
}
