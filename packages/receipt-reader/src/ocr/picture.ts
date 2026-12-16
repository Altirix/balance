/*
 * Pictures for the models of the device reader (D33): grey or RGB bytes, and the bilinear
 * sample that the detector input and the recogniser strips use. Pure.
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

/** Bilinear sample of channel `c` at (x, y), the edges clamped. */
export function sampleBilinear(pic: OcrPicture, x: number, y: number, c: number): number {
  const xi = Math.max(0, Math.min(pic.width - 1, x));
  const yi = Math.max(0, Math.min(pic.height - 1, y));
  const x0 = Math.floor(xi);
  const y0 = Math.floor(yi);
  const x1 = Math.min(pic.width - 1, x0 + 1);
  const y1 = Math.min(pic.height - 1, y0 + 1);
  const fx = xi - x0;
  const fy = yi - y0;
  const ch = pic.channels;
  const at = (xx: number, yy: number): number => pic.data[(yy * pic.width + xx) * ch + c] ?? 0;
  return (
    (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) +
    (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
  );
}

/** A grey picture of core (`prepareReceiptReadings`) as a model picture. No copy. */
export function pictureFromGrey(image: GreyImage): OcrPicture {
  return { width: image.width, height: image.height, channels: 1, data: image.data };
}
