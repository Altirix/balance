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
 * The peek of one receipt line (02 Architecture 13.5), drawn on a canvas so the strict style
 * policy holds: the canvas is sized by its own attributes, the panel placed by CSS classes.
 */

/** Shorter taps pin the peek open instead. */
export const PEEK_HOLD_MS = 250;
const PEEK_NEEDED_PX = 200;
/** Sharp on a phone screen of twice the density. */
const CANVAS_WIDTH = 720;

export interface PeekTarget {
  /** `loading` while a stored picture comes in; null when it is not available. */
  picture: PeekPicture | 'loading' | null;
  index: number;
  box: NormBox;
  coupon?: NormBox;
  /** Context above and below, as a share of the line's height. */
  context?: number | undefined;
}

/** The magnified crop with the line's box drawn and the rest dimmed. */
export function PeekCanvas({ target }: { target: PeekTarget }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'drawing' | 'ready' | 'unavailable'>('drawing');
  const { picture, box, coupon, context } = target;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || picture === null || picture === 'loading') return;
    let live = true;
    setState('drawing');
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
      // The pixels go now, not at the next garbage collection.
      releaseCanvas(canvas);
    };
  }, [picture, box, coupon, context]);

  if (picture === 'loading') {
    return (
      <p className="field__hint line-peek__note" role="status">
        {t.pictures.peek.loading}
      </p>
    );
  }
  if (picture === null) {
    return <p className="field__hint line-peek__note">{t.pictures.peek.unavailable}</p>;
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
        <p className="field__hint line-peek__note">{t.pictures.peek.unavailable}</p>
      ) : null}
    </>
  );
}

interface LinePeekProps {
  target: PeekTarget;
  /** A row that cannot be edited: its press and hold also opens the peek. */
  holdTarget?: RefObject<HTMLElement | null>;
}

type Open = 'closed' | 'peek' | 'pinned';

/**
 * Touch: press and hold to peek, let go to close. Mouse: hover. A tap, Enter or Space pins it;
 * Escape or a second tap closes it. The panel never opens under the finger.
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

  useEffect(() => {
    const row = holdTarget?.current;
    if (row === null || row === undefined) return;
    const up = () => pressEnd();
    const listeners: [string, (event: Event) => void][] = [
      [
        'pointerdown',
        (event) => {
          if ('button' in event && event.button === 0) pressStart();
        },
      ],
      ['pointerup', up],
      ['pointercancel', up],
      ['pointerleave', up],
      [
        'contextmenu',
        (event) => {
          if (held.current) event.preventDefault();
        },
      ],
    ];
    for (const [type, fn] of listeners) row.addEventListener(type, fn);
    return () => {
      for (const [type, fn] of listeners) row.removeEventListener(type, fn);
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
