import type { GreyImage } from '@balance/receipt-reader';
import { fitPicture } from '../attachments/image';

// The canvas work of the scan. Every canvas and bitmap is let go before a function returns, so a
// phone holds one picture at a time.

/** Decoded pixels of a picture, and the way to let them go (called once, in every outcome). */
export interface DecodedPixels {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
  release: () => void;
}

export function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await canvasBlob(canvas, 'image/png');
  if (blob === null) throw new Error('no png');
  return blob;
}

/** Lets the pixel memory of a canvas go now instead of at the next garbage collection. */
export function releaseCanvas(canvas: HTMLCanvasElement | OffscreenCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

function context(canvas: HTMLCanvasElement, settings?: CanvasRenderingContext2DSettings) {
  const ctx = canvas.getContext('2d', settings);
  if (ctx === null) throw new Error('no canvas');
  return ctx;
}

async function drawnPng(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    draw(context(canvas));
    return await canvasPng(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}

export function rgbaPng(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  return drawnPng(width, height, (ctx) => {
    const pixels = ctx.createImageData(width, height);
    pixels.data.set(rgba);
    ctx.putImageData(pixels, 0, 0);
  });
}

export function greyPng(grey: GreyImage): Promise<Blob> {
  const rgba = new Uint8ClampedArray(grey.width * grey.height * 4);
  for (let i = 0; i < grey.data.length; i += 1) {
    const value = grey.data[i] ?? 0;
    rgba.fill(value, i * 4, i * 4 + 3);
    rgba[i * 4 + 3] = 255;
  }
  return rgbaPng(rgba, grey.width, grey.height);
}

export async function decodeWithCanvas(image: Blob): Promise<DecodedPixels> {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  const release = () => {
    bitmap.close();
    releaseCanvas(canvas);
  };
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = context(canvas, { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { rgba: pixels.data, width: pixels.width, height: pixels.height, release };
  } catch (error) {
    release();
    throw error;
  }
}

function keptRows(bitmap: ImageBitmap, cut: { y0: number; y1: number }) {
  const top = Math.max(0, Math.floor(cut.y0 * bitmap.height));
  const bottom = Math.min(bitmap.height, Math.ceil(cut.y1 * bitmap.height));
  return { top, rows: Math.max(1, bottom - top) };
}

/** Cuts rows `y0` to `y1` (normalised) out of a picture. The whole picture when the cut is 0 to 1. */
export async function cutImage(image: Blob, cut: { y0: number; y1: number }): Promise<Blob> {
  if (cut.y0 <= 0 && cut.y1 >= 1) return image;
  const bitmap = await createImageBitmap(image);
  try {
    const { top, rows } = keptRows(bitmap, cut);
    const { width } = bitmap;
    return await drawnPng(width, rows, (ctx) =>
      ctx.drawImage(bitmap, 0, top, width, rows, 0, 0, width, rows),
    );
  } finally {
    bitmap.close();
  }
}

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
 * joined view (a later strip covers the overlap of the one before). As wide as the widest strip.
 */
export async function joinStrips(parts: readonly JoinPart[], aspect: number): Promise<Blob> {
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const part of parts) bitmaps.push(await createImageBitmap(part.image));
    const widest = Math.max(1, ...bitmaps.map((b) => b.width));
    // Drawn straight at the stored size, so a long receipt never needs a canvas over the limits.
    const size = fitPicture({ width: widest, height: Math.max(1, Math.round(aspect * widest)) });
    const { width } = size;
    return await drawnPng(width, size.height, (ctx) =>
      parts.forEach((part, i) => {
        const bitmap = bitmaps[i];
        if (bitmap === undefined) return;
        const { top, rows } = keptRows(bitmap, part);
        const y = Math.round(part.offset * width);
        const height = Math.max(1, Math.round(part.height * width));
        ctx.drawImage(bitmap, 0, top, bitmap.width, rows, 0, y, width, height);
      }),
    );
  } finally {
    for (const bitmap of bitmaps) bitmap.close();
  }
}
