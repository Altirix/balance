import type { OcrReader } from './engine';

/*
 * The device readers (D33, 02 Architecture 13.1). Each line maps an id to a lazy load of the
 * reader's module, so a reader that is not used costs no bundle bytes. A module exports `reader`,
 * an `OcrReader` (see engine.ts). The reader in use is `SCAN_DEVICE_READER` of constants.ts.
 * Adding a reader: one module, one line here (docs/developer-guide.md, "Adding a receipt reader").
 */

/** A lazy load of one reader module. */
export type OcrReaderLoader = () => Promise<OcrReader>;

export const OCR_READERS: Readonly<Record<string, OcrReaderLoader>> = {
  paddle: () => import('./paddle-reader').then((m) => m.reader),
};
