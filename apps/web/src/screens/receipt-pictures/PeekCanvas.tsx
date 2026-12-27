import { useEffect, useRef, useState } from 'react';
import type { NormBox } from '@balance/receipt-reader';
import { t } from '../../i18n';
import { holdPicture, pictureBitmap, tokenOf } from '../../features/receipt-pictures/bitmap';
import { releaseCanvas } from '../../features/scan/canvas';
import {
  boxInCrop,
  boxText,
  peekRect,
  type PeekPicture,
} from '../../features/receipt-pictures/peek';
import '../../styles/receipt-pictures.css';

/*
 * The peek of one receipt line (02 Architecture 13.5), drawn on a canvas so the strict style
 * policy holds: the canvas is sized by its own attributes.
 */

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
