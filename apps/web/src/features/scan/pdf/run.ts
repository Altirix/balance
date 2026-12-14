import type { ScanFailure } from '../failure';
import { decodeWithCanvas, type PreparedPhoto } from '../stitch/read-page';
import type { PhotoList, PhotoRead } from '../stitch/photos';
import type { StitchPieces } from '../stitch/draft';
import { rgbaPng } from '../canvas';
import { browserPdf } from './lib';
import { readPdf, type PdfDeps } from './read';
import { splitTallFile, type TallDeps } from './tall';

type PickedPlan =
  | { kind: 'photos' }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' }
  | {
      kind: 'pieces';
      /** The parts as a photo list: text pages come already read. */
      list: PhotoList;
      pieces: StitchPieces;
      /** The rendering of each text page, by its file, for the viewer and the kept picture. */
      prepared: readonly (readonly [File, PreparedPhoto])[];
    };

/** True for a PDF file. Some pickers give no type: then the name says it. */
export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || (file.type === '' && /\.pdf$/i.test(file.name));
}

const browserTall: TallDeps = { decode: decodeWithCanvas, encode: rgbaPng };

/**
 * What the scan does with the picked files before any photo is read: one PDF becomes its parts,
 * one long screenshot its strips, anything else stays photos. A PDF is never mixed with photos or
 * with another PDF. Never throws.
 */
export async function planPicked(
  files: readonly File[],
  input: { currency: string; signal: AbortSignal },
  deps: { pdf?: PdfDeps; tall?: TallDeps } = {},
): Promise<PickedPlan> {
  const pdfs = files.filter(isPdfFile);
  if (pdfs.length > 0) {
    if (files.length > 1) return { kind: 'failed', failure: { kind: 'pdf_mixed' } };
    const out = await readPdf(
      { file: pdfs[0] as File, currency: input.currency, signal: input.signal },
      deps.pdf ?? browserPdf,
    );
    if (out.kind !== 'ok') return out;
    const prepared = out.pieces.flatMap((p) =>
      p.prepared === null ? [] : [[p.file, p.prepared] as const],
    );
    return piecesPlan(out.pieces, { review: out.review }, prepared);
  }
  const [only] = files;
  if (files.length !== 1 || only === undefined) return { kind: 'photos' };
  const strips = await splitTallFile(only, deps.tall ?? browserTall);
  if (input.signal.aborted) return { kind: 'cancelled' };
  if (strips === null) return { kind: 'photos' };
  const parts = strips.map((file) => ({ file, read: null }));
  return piecesPlan(parts, { review: { kind: 'screenshot', strips: strips.length } }, []);
}

function piecesPlan(
  parts: readonly { file: File; read: PhotoRead | null }[],
  pieces: StitchPieces,
  prepared: readonly (readonly [File, PreparedPhoto])[],
): PickedPlan {
  const photos = parts.map((p, i) => ({ id: `p${i + 1}`, file: p.file, read: p.read }));
  return { kind: 'pieces', list: { photos, nextId: parts.length + 1 }, pieces, prepared };
}
