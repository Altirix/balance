// The scan code that the eval script `tests/eval/src/pdf-receipt.ts` runs in Node, in one place,
// so the eval package has one allowed path into the app. Nothing in the app imports this file.
export { pdfjsDocument, type PdfjsDocument, type PdfjsOps } from './open';
export { DIGITAL_READ_WIDTH } from './constants';
export { readPdf, type PdfPiece } from './read';
export { stripFiles, tallPictureStrips, type RgbaPicture } from './read';
export type { OcrEngine } from '../ocr/device';
export { readPhoto } from '../stitch/read-page';
export type { DecodedPixels } from '../canvas';
export type { PhotoRead } from '../stitch/photos';
export { assembleStitch, type StitchPieces } from '../stitch/draft';
