/*
 * The receipt reader: camera capture, on-device OCR, the layout reader that turns OCR lines into a
 * scan draft, and the compare of two readings. Pure, like core; the ledger never imports it.
 */

export * from './text/index';
export * from './capture/config';
export * from './capture/frame';
export * from './capture/travel';
export * from './capture/analyze';
export * from './capture/guide';
export * from './capture/layout';
export * from './capture/trigger';
export * from './capture/sweep';
export * from './capture/diagnostics';
export * from './ocr/geometry';
export * from './ocr/detect';
export * from './ocr/picture';
export * from './ocr/recognise';
export * from './ocr/rows';
export * from './ocr/read';
export * from './compare/compare';
export * from './compare/align';
export * from './compare/types';
