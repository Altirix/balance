/*
 * Limits and settings of PDF receipts and digital pictures (F14, 02 Architecture 13.6). One
 * place, so no number is repeated in code. The pdf.js files are served from the app's own origin
 * under `PDF_ASSET_BASE` (see `apps/web/pdf-assets.ts`), never from a CDN.
 */

/** Largest PDF file the scan opens. */
export const PDF_MAX_BYTES = 10 * 1024 * 1024;

/** Most pages of one receipt PDF: the same cap as photos of one receipt. */
export const PDF_MAX_PAGES = 12;

/** Most rendered strips of one PDF (a very tall page gives several). */
export const PDF_MAX_STRIPS = 24;

/** Width the page is rendered at, in pixels, when the scale limits allow it. */
export const PDF_RENDER_WIDTH = 1400;

/** Smallest and largest scale of a rendering (1 is 72 pixels per inch). */
export const PDF_MIN_SCALE = 1;
export const PDF_MAX_SCALE = 4;

/** Most pixels of one rendered strip: the canvas memory of the scan stays small. */
export const PDF_MAX_STRIP_PIXELS = 4_200_000;

/** Most height over width of one rendered strip of a page read from its text. */
export const PDF_TEXT_STRIP_ASPECT = 2;

/** Most height over width of one rendered strip of a scanned page. Most pages fit in one. */
export const PDF_PICTURE_STRIP_ASPECT = 2;

/**
 * A digital picture taller than this many widths (a long screenshot, the one picture of a slid
 * PDF) is cut into strips at blank rows, so no printed row is cut, and the strips are read in
 * order like the pages of a PDF.
 */
export const TALL_PICTURE_ASPECT = 2.2;

/** Most height over width of one strip of a tall picture. */
export const TALL_STRIP_ASPECT = 1.2;

/** Most strips of one tall picture; a longer one is read in fewer, taller strips. */
export const TALL_MAX_STRIPS = 24;

/**
 * Width a digital picture (screenshot, PDF picture) is scaled to before the reader reads it, in
 * pixels. Small print is made larger; measured in the eval package (`pdf-receipt`).
 */
export const DIGITAL_READ_WIDTH = 1200;

/** Version of pdf.js. The build stops when the package is another version. */
export const PDF_VERSION = '6.5.438';

/** Folder of the pdf.js data files (standard fonts, character maps, decoders) on the origin. */
export const PDF_ASSET_BASE = `/pdfjs/${PDF_VERSION}/`;

/** Cache Storage name of the pdf.js data files and code, filled on first use. */
export const PDF_CACHE_NAME = `balance-pdfjs-${PDF_VERSION}`;

/** MIME type of a PDF file. */
export const PDF_MIME = 'application/pdf';
