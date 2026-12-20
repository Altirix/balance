import { PREVIEW_DEFAULT_ADVANCE, previewLayout, type RowProfile } from '@balance/receipt-reader';
import { PREVIEW_JPEG_QUALITY, PREVIEW_WIDTH } from './config';
import { canvasBlob, releaseCanvas } from '../canvas';

export interface CameraPiece {
  readonly id: string;
  readonly still: Blob;
  readonly preview: Blob | null;
  /** Travel from the photo before as a share of the picture height, or null when unknown. */
  readonly advance: number | null;
  readonly profile: RowProfile | null;
  /** The camera did not know where the photo lies: the reader places it by its lines. */
  readonly placedByReading?: boolean;
}

export function piecesToFiles(pieces: readonly CameraPiece[]): File[] {
  return pieces.map((p, i) => {
    const type = p.still.type === '' ? 'image/jpeg' : p.still.type;
    const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
    return new File([p.still], `receipt-camera-${i + 1}.${ext}`, { type });
  });
}

/**
 * Each small picture under the one before by the travel the camera measured, as a JPEG. Only for
 * the eye: the reader reads each full size photo on its own. Null when it cannot be drawn.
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
