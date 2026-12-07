/*
 * Small canvas helpers of the scan. The pictures stay in memory on the device.
 */

/** The picture of a canvas as a file of `type`, or null when the browser cannot make one. */
export function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** The picture of a canvas as a PNG. Throws when the browser cannot make one. */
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

/** A PNG of RGBA pixels. Throws when the browser cannot make one. The canvas is let go. */
export async function rgbaPng(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    const pixels = ctx.createImageData(width, height);
    pixels.data.set(rgba);
    ctx.putImageData(pixels, 0, 0);
    return await canvasPng(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}
