import {
  OCR_GREY_SCALE,
  OCR_GREY_WEIGHTS,
  OCR_MAX_UPSCALE,
  OCR_MIN_LONG_SIDE,
} from './constants';

/** The scale for a photo: small photos grow up to `OCR_MIN_LONG_SIDE`, never more than the cap. */
export function ocrScale(width: number, height: number): number {
  const long = Math.max(width, height);
  if (long <= 0 || long >= OCR_MIN_LONG_SIDE) return 1;
  return Math.min(OCR_MAX_UPSCALE, OCR_MIN_LONG_SIDE / long);
}

/** Turns RGBA pixels into grey in place (alpha stays). */
export function toGrey(data: Uint8ClampedArray): void {
  const { red, green, blue } = OCR_GREY_WEIGHTS;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const grey = Math.round(
      ((data[i] ?? 0) * red + (data[i + 1] ?? 0) * green + (data[i + 2] ?? 0) * blue) /
        OCR_GREY_SCALE,
    );
    data[i] = grey;
    data[i + 1] = grey;
    data[i + 2] = grey;
  }
}

/**
 * The picture for the reader: the output of `prepareImage` (upright, metadata free, not too
 * large), made grey, and made larger when it is small. Returns a PNG, so the grey is not
 * changed by a lossy step. The picture stays on the device.
 */
export async function prepareForOcr(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = ocrScale(bitmap.width, bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) throw new Error('no canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    toGrey(pixels.data);
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    canvas.width = 0;
    canvas.height = 0;
    if (blob === null) throw new Error('no png');
    return blob;
  } finally {
    bitmap.close();
  }
}
