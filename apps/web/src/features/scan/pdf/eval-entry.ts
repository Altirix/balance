/*
 * The scan code the eval script `tests/eval/src/pdf-receipt.ts` runs in Node (02 Architecture
 * 13.6), in one place, so the eval package has one allowed path into the app. Nothing in the
 * app imports this file.
 */
export { pdfjsDocument, type PdfjsDocument, type PdfjsOps } from './adapter';
export { DIGITAL_READ_WIDTH } from './constants';
export { readPdf, type PdfPiece } from './read';
export { stripFiles, tallPictureStrips, type RgbaPicture } from './tall';
export type { OcrEngine } from '../ocr/engine';
export { readPhoto, type DecodedPixels } from '../stitch/read-page';
export type { PhotoRead } from '../stitch/photos';
export { assembleStitch, type StitchPieces } from '../stitch/run';
