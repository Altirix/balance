import { blankStrips, digitalGrey, looksDigital, type TallStrip } from '@balance/core';
import { TALL_MAX_STRIPS, TALL_PICTURE_ASPECT, TALL_STRIP_ASPECT } from './constants';

/*
 * Tall digital pictures (02 Architecture 13.6): a long screenshot of a shop app's receipt, or the
 * one tall picture inside a slid PDF. The reader reads small print badly when a picture is made
 * small enough to fit its limit, so the picture is cut into strips at blank rows (no printed row
 * is cut) and the strips are read in order like the pages of a PDF, with no overlap search.
 * Camera photos are never cut here: they fail the digital test and keep the photo path.
 *
 * DOM-free: the caller decodes and encodes.
 */

/** RGBA pixels of a decoded picture. */
export interface RgbaPicture {
  readonly rgba: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
}

/**
 * The strips of a tall digital picture, or null when it is not tall or does not look digital
 * (then it is read whole, as before). `force` skips the digital test: the one picture of a slid
 * PDF is a receipt drawn by a computer even when its background is not plain white.
 */
export function tallPictureStrips(
  picture: RgbaPicture,
  force = false,
  aspect = TALL_STRIP_ASPECT,
): TallStrip[] | null {
  const { rgba, width, height } = picture;
  if (!(width > 0 && height > TALL_PICTURE_ASPECT * width)) return null;
  if (!force && !looksDigital(rgba, width, height)) return null;
  const grey = digitalGrey(rgba, width, height, null);
  const most = Math.max(width * aspect, (height / TALL_MAX_STRIPS) * 1.1);
  const strips = blankStrips(grey, most);
  return strips.length > 1 ? strips : null;
}

/** The rows `y0` to `y1` of a picture, with any transparent pixels put on white. */
export function cropOnWhite(picture: RgbaPicture, strip: TallStrip): Uint8ClampedArray {
  const { rgba, width } = picture;
  const out = new Uint8ClampedArray(width * (strip.y1 - strip.y0) * 4);
  for (let o = 0, i = strip.y0 * width * 4; o < out.length; o += 4, i += 4) {
    const a = (rgba[i + 3] ?? 255) / 255;
    out[o] = Math.round((rgba[i] ?? 0) * a + 255 * (1 - a));
    out[o + 1] = Math.round((rgba[i + 1] ?? 0) * a + 255 * (1 - a));
    out[o + 2] = Math.round((rgba[i + 2] ?? 0) * a + 255 * (1 - a));
    out[o + 3] = 255;
  }
  return out;
}

/** Seams: the canvas of the page in the app, a browser page in the eval package. */
export interface TallDeps {
  decode: (file: Blob) => Promise<RgbaPicture & { release?: () => void }>;
  encode: (rgba: Uint8ClampedArray, width: number, height: number) => Promise<Blob>;
}

/**
 * One picked file as strip files when it is a tall digital picture (PNG only: a lossy file is
 * not judged digital), else null. Never throws: a file it cannot decode is left to the photo
 * path, which reports it.
 */
export async function splitTallFile(file: File, deps: TallDeps): Promise<File[] | null> {
  if (file.type !== 'image/png') return null;
  let decoded: (RgbaPicture & { release?: () => void }) | null = null;
  try {
    decoded = await deps.decode(file);
    return await stripFiles(decoded, tallPictureStrips(decoded), deps, 'screenshot');
  } catch {
    return null;
  } finally {
    decoded?.release?.();
  }
}

/** PNG files of the strips of a picture, named `<stem>-<n>.png`. Null when there are none. */
export async function stripFiles(
  picture: RgbaPicture,
  strips: readonly TallStrip[] | null,
  deps: Pick<TallDeps, 'encode'>,
  stem: string,
): Promise<File[] | null> {
  if (strips === null) return null;
  const files: File[] = [];
  for (const [k, strip] of strips.entries()) {
    const blob = await deps.encode(cropOnWhite(picture, strip), picture.width, strip.y1 - strip.y0);
    files.push(new File([blob], `${stem}-${k + 1}.png`, { type: 'image/png' }));
  }
  return files;
}
