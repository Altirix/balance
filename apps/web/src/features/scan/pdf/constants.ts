// Limits and settings of PDF receipts and digital pictures. Imported by Node build files: no DOM.

export const PDF_MAX_BYTES = 10 * 1024 * 1024;

/** The same cap as photos of one receipt. */
export const PDF_MAX_PAGES = 12;

/** A very tall page gives several strips. */
export const PDF_MAX_STRIPS = 24;

export const PDF_RENDER_WIDTH = 1400;

/** 1 is 72 pixels per inch. */
export const PDF_MIN_SCALE = 1;
export const PDF_MAX_SCALE = 4;

export const PDF_MAX_STRIP_PIXELS = 4_200_000;

// Bounds of every PDF the app opens (review IP-1): a crafted PDF of 2 kB can ask for a picture of
// hundreds of megabytes or millions of drawing steps; a real receipt is far inside these.

/** A larger picture inside a PDF is not decoded. */
export const PDF_MAX_IMAGE_PIXELS = 32 * 1024 * 1024;

/** Above the largest drawing (6 million) and under the 16.7 million phone browsers allow. */
export const PDF_MAX_CANVAS_PIXELS = 8_000_000;

export const PDF_MAX_PAGE_TEXT_ITEMS = 20_000;

/** Past this, a call into pdf.js ends the document's worker and the file counts as damaged. */
export const PDF_STEP_TIMEOUT_MS = 8_000;

/** Most height over width of one rendered strip of a page. */
export const PDF_STRIP_ASPECT = 2;

/** A digital picture taller than this many widths is cut into strips at blank rows. */
export const TALL_PICTURE_ASPECT = 2.2;

export const TALL_STRIP_ASPECT = 1;

/** A longer picture is read in fewer, taller strips. */
export const TALL_MAX_STRIPS = 24;

/** A digital picture is scaled to this width before it is read (measured in the eval package). */
export const DIGITAL_READ_WIDTH = 1480;

/** The build stops when the package is another version. */
export const PDF_VERSION = '6.5.438';

export const PDF_ASSET_BASE = `/pdfjs/${PDF_VERSION}/`;

export const PDF_CACHE_NAME = `balance-pdfjs-${PDF_VERSION}`;
