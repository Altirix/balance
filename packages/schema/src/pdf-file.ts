/*
 * The structure check of a stored PDF (a bill of a recurring run, D19). One reader for the web app
 * and the API. A PDF is kept as it came: it is not re-encoded the way a photo is. So the check
 * refuses what a bill never needs: scripts, actions that run on open, launch and form actions,
 * embedded files, rich media and XFA forms. Names are read with their `#xx` escapes undone, so
 * `/J#61vaScript` counts as `/JavaScript`. Names inside compressed streams cannot be read without
 * a full parser: the API serves every PDF as a sandboxed download, and the app draws it with
 * PDF.js with scripting off, so such a name does nothing there either. Pure functions on bytes.
 */

/** Versions that the header may name: `%PDF-1.0` to `%PDF-1.7`, and `%PDF-2.0`. */
const HEADER = /^%PDF-(1\.[0-7]|2\.0)/;

/** Bytes from the end in which `%%EOF` must stand. Writers add a few bytes after it. */
const EOF_WINDOW = 1024;

/** Names of active content that a stored PDF may not hold. */
const ACTIVE_NAMES = [
  'JavaScript',
  'JS',
  'AA',
  'OpenAction',
  'Launch',
  'SubmitForm',
  'ImportData',
  'GoToR',
  'GoToE',
  'EmbeddedFile',
  'EmbeddedFiles',
  'RichMedia',
  'XFA',
] as const;

/** What the check found. `problems` is empty for a PDF that may be stored. */
export interface PdfFile {
  /** The header names a known PDF version. */
  readonly header: boolean;
  /** `%%EOF` stands near the end: the file is not cut off. */
  readonly ended: boolean;
  /** Active-content names that the file holds, each once, in the order of `ACTIVE_NAMES`. */
  readonly active: string[];
}

/** True when the first bytes are those of a PDF. A `Content-Type` is never trusted. */
export function sniffPdf(bytes: Uint8Array): boolean {
  return HEADER.test(latin1(bytes, 0, 9));
}

/** The bytes as text, one character for each byte. Only ASCII is looked at. */
function latin1(bytes: Uint8Array, start: number, end: number): string {
  return new TextDecoder('latin1').decode(bytes.subarray(start, end));
}

/** Bytes that end a PDF name (white space and delimiters, PDF 32000-1 section 7.2.2). */
const NAME_END = /[\s()<>[\]{}/%]/;

/** Every name in the text (`/Name`), with `#xx` escapes undone. */
function namesIn(text: string): Set<string> {
  const names = new Set<string>();
  let at = text.indexOf('/');
  while (at !== -1) {
    let end = at + 1;
    while (end < text.length && !NAME_END.test(text[end] ?? ' ')) end += 1;
    const raw = text.slice(at + 1, end);
    names.add(
      raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    );
    at = text.indexOf('/', end);
  }
  return names;
}

/** Reads the header, the end marker and the names of a PDF. */
export function readPdfFile(bytes: Uint8Array): PdfFile {
  const text = latin1(bytes, 0, bytes.length);
  const names = namesIn(text);
  return {
    header: sniffPdf(bytes),
    ended: text.lastIndexOf('%%EOF') >= Math.max(0, text.length - EOF_WINDOW),
    active: ACTIVE_NAMES.filter((name) => names.has(name)),
  };
}

/** True when the file is a whole PDF with no active content. */
export function isCleanPdf(bytes: Uint8Array): boolean {
  const file = readPdfFile(bytes);
  return file.header && file.ended && file.active.length === 0;
}
