import type { ScanFailure } from '../failure';
import { decodeWithCanvas, type PreparedPhoto } from '../stitch/read-page';
import type { PhotoList } from '../stitch/photos';
import type { StitchPieces } from '../stitch/run';
import { rgbaPng } from '../canvas';
import { PDF_MIME } from './constants';
import { browserPdf } from './lib';
import { readPdf, type PdfDeps } from './read';
import { splitTallFile, type TallDeps } from './tall';

/*
 * What the scan does with the files the member picked (02 Architecture 13.6), before any photo
 * is read: one PDF becomes its parts (`readPdf`), one long screenshot becomes its strips
 * (`splitTallFile`), anything else stays photos. A PDF is never mixed with photos or with
 * another PDF. Everything stays in memory on the device.
 */

export type PickedPlan =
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
  return file.type === PDF_MIME || (file.type === '' && /\.pdf$/i.test(file.name));
}

export interface PlanDeps {
  pdf?: PdfDeps;
  tall?: TallDeps;
}

const browserTall: TallDeps = { decode: decodeWithCanvas, encode: rgbaPng };

/** The plan for the picked files. Never throws. */
export async function planPicked(
  files: readonly File[],
  input: { currency: string; signal: AbortSignal },
  deps: PlanDeps = {},
): Promise<PickedPlan> {
  const pdfs = files.filter(isPdfFile);
  if (pdfs.length > 0) {
    if (files.length > 1) return { kind: 'failed', failure: { kind: 'pdf_mixed' } };
    const out = await readPdf(
      { file: pdfs[0] as File, currency: input.currency, signal: input.signal },
      deps.pdf ?? browserPdf,
    );
    if (out.kind !== 'ok') return out;
    return {
      kind: 'pieces',
      list: {
        photos: out.pieces.map((p, i) => ({ id: `p${i + 1}`, file: p.file, read: p.read })),
        nextId: out.pieces.length + 1,
      },
      pieces: { review: out.review },
      prepared: out.pieces.flatMap((p) =>
        p.prepared === null ? [] : [[p.file, p.prepared] as const],
      ),
    };
  }
  const [only] = files;
  if (files.length !== 1 || only === undefined) return { kind: 'photos' };
  const strips = await splitTallFile(only, deps.tall ?? browserTall);
  if (input.signal.aborted) return { kind: 'cancelled' };
  if (strips === null) return { kind: 'photos' };
  return {
    kind: 'pieces',
    list: {
      photos: strips.map((file, i) => ({ id: `p${i + 1}`, file, read: null })),
      nextId: strips.length + 1,
    },
    pieces: { review: { kind: 'screenshot', strips: strips.length } },
    prepared: [],
  };
}
