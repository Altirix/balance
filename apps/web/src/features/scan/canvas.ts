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
