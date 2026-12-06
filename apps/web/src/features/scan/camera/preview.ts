import { previewLayout, type RowProfile } from '@balance/core';
import { PREVIEW_DEFAULT_ADVANCE, PREVIEW_JPEG_QUALITY, PREVIEW_WIDTH } from './config';
import { canvasBlob, releaseCanvas } from '../canvas';

/*
 * The photos of the receipt camera in memory, and the joined preview for the member
 * (02 Architecture 13.3). The preview places the small picture of each photo under the one before
 * by the travel that the camera measured. No blending. It is only for the eye: the reader reads
 * each full size photo on its own.
 */

/** One photo of the receipt camera. */
export interface CameraPiece {
  readonly id: string;
  /** The full size still for the reader. */
  readonly still: Blob;
  /** The small picture of the same view, or null. */
  readonly preview: Blob | null;
  /** Travel from the photo before as a share of the picture height, or null when unknown. */
  readonly advance: number | null;
  /** Row profile of the live view when the photo was taken, for the travel. */
  readonly profile: RowProfile | null;
  /** True when the camera did not know where the photo lies: the reader places it by its lines. */
  readonly placedByReading?: boolean;
}

/** The stills as files for the reader, in order. */
export function piecesToFiles(pieces: readonly CameraPiece[]): File[] {
  return pieces.map((p, i) => {
    const type = p.still.type === '' ? 'image/jpeg' : p.still.type;
    const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
    return new File([p.still], `receipt-camera-${i + 1}.${ext}`, { type });
  });
}

/**
 * The joined preview as a JPEG, or null when the browser cannot draw it (no canvas, a piece
 * without a small picture). Every bitmap and the canvas are let go before it returns.
 */
export async function joinPreview(pieces: readonly CameraPiece[]): Promise<Blob | null> {
  if (pieces.length === 0 || typeof createImageBitmap !== 'function') return null;
  const bitmaps: ImageBitmap[] = [];
  const canvas = document.createElement('canvas');
  try {
    for (const piece of pieces) {
      if (piece.preview === null) return null;
      bitmaps.push(await createImageBitmap(piece.preview));
    }
    const heights = bitmaps.map((b) => Math.round((b.height * PREVIEW_WIDTH) / b.width));
    const layout = previewLayout(
      pieces.map((p, i) => ({ height: heights[i] ?? 0, advance: p.advance })),
      PREVIEW_DEFAULT_ADVANCE,
    );
    canvas.width = PREVIEW_WIDTH;
    canvas.height = Math.max(1, layout.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;
    bitmaps.forEach((b, i) => {
      ctx.drawImage(b, 0, layout.tops[i] ?? 0, PREVIEW_WIDTH, heights[i] ?? 0);
    });
    return await canvasBlob(canvas, 'image/jpeg', PREVIEW_JPEG_QUALITY);
  } catch {
    return null;
  } finally {
    for (const b of bitmaps) b.close();
    releaseCanvas(canvas);
  }
}
