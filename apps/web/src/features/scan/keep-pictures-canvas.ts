import { fitPicture } from '../attachments/image';
import { canvasPng, releaseCanvas } from './canvas';

/*
 * Cuts the kept parts out of processed strips with a canvas. The result is a PNG in memory; the
 * attachment pipeline then resizes it, encodes it as WebP or JPEG and strips every metadata block,
 * like any photo of an expense.
 */

/** The pixel rows of the normalised part `y0` to `y1` of a bitmap: at least one. */
function keptRows(bitmap: ImageBitmap, cut: { y0: number; y1: number }) {
  const top = Math.max(0, Math.floor(cut.y0 * bitmap.height));
  const bottom = Math.min(bitmap.height, Math.ceil(cut.y1 * bitmap.height));
  return { top, rows: Math.max(1, bottom - top) };
}

/** Cuts rows `y0` to `y1` (normalised) out of a picture. The whole picture when the cut is 0 to 1. */
export async function cutStrip(image: Blob, cut: { y0: number; y1: number }): Promise<Blob> {
  if (cut.y0 <= 0 && cut.y1 >= 1) return image;
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  try {
    const { top, rows: height } = keptRows(bitmap, cut);
    canvas.width = bitmap.width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, top, bitmap.width, height, 0, 0, bitmap.width, height);
    return await canvasPng(canvas);
  } finally {
    bitmap.close();
    releaseCanvas(canvas);
  }
}

/** One strip part of a joined picture: its picture, its kept rows, and its place on the picture. */
interface JoinPart {
  image: Blob;
  y0: number;
  y1: number;
  /** Top and height on the joined picture, in picture widths. */
  offset: number;
  height: number;
}

/**
 * Draws neighbouring strip parts onto one picture `aspect` widths tall, each at its place of the
 * joined view (a later strip covers the overlap of the one before, with no blending). The picture
 * is as wide as the widest strip. Every bitmap and the canvas are let go before it returns.
 */
export async function joinStrips(parts: readonly JoinPart[], aspect: number): Promise<Blob> {
  const bitmaps: ImageBitmap[] = [];
  const canvas = document.createElement('canvas');
  try {
    for (const part of parts) bitmaps.push(await createImageBitmap(part.image));
    const widest = Math.max(1, ...bitmaps.map((b) => b.width));
    // Drawn straight at the stored size, so a long receipt never needs a canvas over the limits.
    const size = fitPicture({ width: widest, height: Math.max(1, Math.round(aspect * widest)) });
    const width = size.width;
    canvas.width = width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    parts.forEach((part, i) => {
      const bitmap = bitmaps[i];
      if (bitmap === undefined) return;
      const { top, rows } = keptRows(bitmap, part);
      ctx.drawImage(
        bitmap,
        0,
        top,
        bitmap.width,
        rows,
        0,
        Math.round(part.offset * width),
        width,
        Math.max(1, Math.round(part.height * width)),
      );
    });
    return await canvasPng(canvas);
  } finally {
    for (const bitmap of bitmaps) bitmap.close();
    releaseCanvas(canvas);
  }
}
