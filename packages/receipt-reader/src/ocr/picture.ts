/*
 * Pictures for the models of the device reader (D33): grey or RGB bytes, and the bilinear
 * sampling that the detector input and the recogniser strips use. Pure.
 */
import type { GreyImage } from '../text/image';

/** Pixels of a picture for the models: 1 (grey) or 3 (RGB) channels, row major, interleaved. */
export interface OcrPicture {
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 3;
  readonly data: Uint8Array;
}

/** RGB (alpha dropped) from RGBA. */
export function rgbFromRgba(rgba: ArrayLike<number>, width: number, height: number): OcrPicture {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < width * height; i += 1, j += 3) {
    data[j] = rgba[i * 4] ?? 0;
    data[j + 1] = rgba[i * 4 + 1] ?? 0;
    data[j + 2] = rgba[i * 4 + 2] ?? 0;
  }
  return { width, height, channels: 3, data };
}

/**
 * Adds the bilinear sample at (x, y), the edges clamped, of every channel to `acc` (one entry per
 * channel). The four neighbours and their weights are worked out once for all channels: the
 * detector input and the recogniser strips call this for every pixel they make.
 */
export function addBilinear(pic: OcrPicture, x: number, y: number, acc: Float64Array): void {
  const { width, height, channels, data } = pic;
  const xi = Math.max(0, Math.min(width - 1, x));
  const yi = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(xi);
  const y0 = Math.floor(yi);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = xi - x0;
  const fy = yi - y0;
  const topLeft = (y0 * width + x0) * channels;
  const topRight = (y0 * width + x1) * channels;
  const bottomLeft = (y1 * width + x0) * channels;
  const bottomRight = (y1 * width + x1) * channels;
  for (let c = 0; c < channels; c += 1) {
    const top = (data[topLeft + c] as number) * (1 - fx) + (data[topRight + c] as number) * fx;
    const bottom =
      (data[bottomLeft + c] as number) * (1 - fx) + (data[bottomRight + c] as number) * fx;
    acc[c] = (acc[c] as number) + (top * (1 - fy) + bottom * fy);
  }
}

/** A grey picture of core (`prepareReceiptReadings`) as a model picture. No copy. */
export function pictureFromGrey(image: GreyImage): OcrPicture {
  return { width: image.width, height: image.height, channels: 1, data: image.data };
}
