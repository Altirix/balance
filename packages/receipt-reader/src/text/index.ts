export { readReceiptLayout } from './layout';
export { mergeReceiptPages } from './merge';
export { greyFromRgba, scaleGrey, type GreyImage } from './image';
export { prepareFlatPage, prepareReceiptView, type OutlinePoint } from './prepare';
export { layoutScanDraft, type LayoutScanDraft } from './scan-draft';
export { EMPTY_TOTALS } from './layout-types';
export type {
  MergedReceipt,
  LayoutCheck,
  ReceiptLayoutPage,
  LayoutLine,
  LayoutTotals,
  LayoutTaxGroup,
} from './layout-types';
export {
  fromStoredBox,
  rebaseBox,
  receiptCrop,
  stackStrips,
  toStoredBox,
  normaliseBox,
  unionBox,
  type ItemPosition,
  type NormBox,
  type PagePoint,
  type StripCut,
  type StripPlacement,
} from './position';
export type { OcrLine, OcrPage } from './types';
export {
  ocrPageFromTextItems,
  pdfTextChars,
  textRotation,
  viewportMatrix,
  type PdfMatrix,
  type PdfTextItem,
} from './pdf-text';
export { stackReceiptPages } from './stack';
export {
  blankStrips,
  boxStrips,
  digitalGrey,
  gapStrips,
  looksDigital,
  type TallStrip,
} from './digital';
export {
  paginatedImage,
  pdfImageRgba,
  pdfPageKind,
  type PdfPageFacts,
  type PdfPagePicture,
} from './pdf-plan';
export {
  billRows,
  PDF_PAGE_MAX_CELLS,
  readBill,
  type BillReading,
  type BillReadingLine,
  type BillPayment,
} from './bill';
