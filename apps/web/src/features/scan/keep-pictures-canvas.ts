/*
 * Cuts the kept part out of one processed strip with a canvas (02 Architecture 9.6). The result
 * is a PNG in memory; the attachment pipeline then resizes it to the 1600 pixel rule, encodes it
 * as WebP or JPEG and strips every metadata block, like any photo of an expense.
 */

/** The kept part of a strip, normalised top and bottom. */
export interface CutRange {
  y0: number;
  y1: number;
}

/** Cuts rows `y0` to `y1` (normalised) out of a picture. The whole picture when the cut is 0 to 1. */
export async function cutStrip(image: Blob, cut: CutRange): Promise<Blob> {
  if (cut.y0 <= 0 && cut.y1 >= 1) return image;
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  try {
    const top = Math.max(0, Math.floor(cut.y0 * bitmap.height));
    const bottom = Math.min(bitmap.height, Math.ceil(cut.y1 * bitmap.height));
    const height = Math.max(1, bottom - top);
    canvas.width = bitmap.width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, top, bitmap.width, height, 0, 0, bitmap.width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob === null) throw new Error('no png');
    return blob;
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
