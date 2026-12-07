export { parseReceiptText } from './parse';
export { readReceiptLayout } from './layout';
export { LINE_MATCH_MIN, lineSimilarity, mergeReceiptPages } from './merge';
export {
  PAPER_WIDTH,
  blurThreshold,
  cropGrey,
  findPaper,
  flattenBackground,
  greyFromRgba,
  scaleGrey,
  stretchContrast,
  type GreyImage,
  type PixelBox,
  type PrepareOptions,
  type PreparedReceiptImage,
} from './image';
export {
  PADDLE_READING,
  RECEIPT_READINGS,
  STRAIGHT_PAPER_WIDTH,
  paperOutline,
  preparationSteps,
  prepareReceiptImage,
  prepareReceiptReadings,
  prepareReceiptView,
  type OutlinePoint,
  type PreparedReceiptReadings,
  type ReceiptPreparationView,
  type ReceiptReadingOptions,
} from './prepare';
export {
  balancedGrey,
  deskewAngle,
  findPaperEdges,
  rectifyPaper,
  rowSlopes,
  shearGrey,
  shearRows,
  type BalancedGreyOptions,
  type EdgeLine,
  type PaperEdges,
  type RectifiedPaper,
  type RectifyOptions,
} from './paper';
export { fuseReadings, voteLines, type FuseOptions } from './fuse';
export {
  layoutScanDraft,
  type LayoutReading,
  type LayoutScanDraft,
  type LayoutScanDraftOptions,
} from './scan-draft';
export { checkReceiptLayout, linkLayoutCoupons, type LayoutCheckOptions } from './checks';
export type {
  MergedReceipt,
  LayoutCheck,
  LayoutCheckResult,
  ReceiptLayoutPage,
  ReceiptLayoutWarning,
  ReceiptLayoutWarningCode,
  LayoutLine,
  LayoutSeam,
  LayoutTotals,
  LayoutTaxGroup,
} from './layout-types';
export { receiptTextLocales } from './locale';
export {
  RECEIPT_CROP_MARGIN,
  betterPlace,
  edgeDistance,
  fromStoredBox,
  normaliseBox,
  positionFromOcrLines,
  rebaseBox,
  receiptCrop,
  stackStrips,
  toStoredBox,
  unionBox,
  type ItemPosition,
  type LinePlace,
  type NormBox,
  type PagePoint,
  type PlacedOcrLine,
  type ReceiptCropInput,
  type StripCut,
  type StripPlacement,
  type StripShape,
} from './position';
export type {
  OcrBox,
  OcrLine,
  OcrPage,
  ReceiptTextConfidence,
  ReceiptTextLocale,
  ReceiptTextOnlyWarningCode,
  ReceiptTextOptions,
  ReceiptTextResult,
  ReceiptTextWarning,
  ReceiptTextWarningCode,
} from './types';
export {
  PDF_COLUMN_GAP,
  multiplyMatrix,
  ocrPageFromTextItems,
  pdfItemText,
  pdfTextChars,
  textRotation,
  viewportMatrix,
  type PdfMatrix,
  type PdfTextItem,
  type PdfTextPage,
  type PdfTextPageOptions,
} from './pdf-text';
export { STACK_EDGE_SHARE, stackReceiptPages, type StackOptions } from './stack';
export {
  DIGITAL_NEAR_WHITE_SHARE,
  DIGITAL_WHITE_SHARE,
  blankStrips,
  boxStrips,
  digitalGrey,
  gapStrips,
  looksDigital,
  tallStrips,
  type TallStrip,
  type TallStripOptions,
} from './digital';
export {
  PDF_IMAGE_KIND,
  PDF_PICTURE_MIN_SHARE,
  PDF_TEXT_MIN_CHARS,
  PDF_TEXT_MIN_DENSITY,
  paginatedImage,
  pdfImageRgba,
  pdfPageKind,
  pictureShare,
  type PdfPageFacts,
  type PdfPageKind,
  type PdfPagePicture,
} from './pdf-plan';
