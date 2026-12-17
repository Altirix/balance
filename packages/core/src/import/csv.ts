import {
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
} from '@balance/schema';
import { issue, type FileIssueCode, type ImportIssue } from './issues';

/** Hard limits of the CSV reader. Defaults come from `packages/schema/src/limits.ts`. */
export interface CsvLimits {
  /** Largest input in UTF-8 bytes. */
  readonly maxBytes: number;
  /** Largest number of records, blank ones included. */
  readonly maxRecords: number;
  /** Largest number of cells in one record. */
  readonly maxColumns: number;
  /** Largest cell length in UTF-16 code units. */
  readonly maxCellLength: number;
}

/** Limits from the schema package. */
export const CSV_LIMITS: CsvLimits = Object.freeze({
  maxBytes: MAX_IMPORT_FILE_BYTES,
  maxRecords: MAX_IMPORT_ROWS,
  maxColumns: MAX_IMPORT_COLUMNS,
  maxCellLength: MAX_IMPORT_CELL_LENGTH,
});

/** One CSV record. `line` is the 1-based line where it starts. Cells are plain text, never evaluated. */
export interface CsvRecord {
  readonly line: number;
  readonly cells: readonly string[];
}

/** Result of `parseCsv`: the records, or the first problem that stops the file. */
export type CsvResult =
  | { readonly ok: true; readonly records: readonly CsvRecord[] }
  | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };

const QUOTE = 0x22;
const COMMA = 0x2c;
const CR = 0x0d;
const LF = 0x0a;
const BOM = 0xfeff;

/**
 * Counts the UTF-8 bytes of `text`, but stops once the count passes `limit`. Lone surrogates
 * count as 3 bytes, like the replacement character they encode to.
 */
export function utf8ByteLength(text: string, limit = Number.POSITIVE_INFINITY): number {
  let bytes = 0;
  for (let i = 0; i < text.length && bytes <= limit; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Decodes file bytes as strict UTF-8, or as strict UTF-16 when the file starts with a UTF-16 byte
 * order mark (Settle Up's "Export to CSV" writes UTF-16 LE). Returns null for invalid text or for
 * a file over the byte limit. A leading byte order mark stays in the text; `parseCsv` removes it.
 */
export function decodeText(bytes: Uint8Array, maxBytes = MAX_IMPORT_FILE_BYTES): string | null {
  if (bytes.length > maxBytes) return null;
  const encoding = utf16Encoding(bytes) ?? 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** `utf-16le` or `utf-16be` when the bytes start with that byte order mark, else null. */
function utf16Encoding(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  return null;
}

class CsvStop extends Error {
  constructor(readonly issue: ImportIssue<FileIssueCode>) {
    super(issue.message);
  }
}

function stop(code: FileIssueCode, message: string, line: number, column: number | null): never {
  throw new CsvStop(issue(code, message, line, column));
}

/**
 * Strict RFC 4180 reader (F13). Rules:
 * - Fields are separated by `,`. Records end with CRLF or LF; a CR alone outside quotes is an
 *   error. A final line break is optional. A leading byte order mark is removed.
 * - A quoted field starts with `"` and ends with `"`; `""` inside it is one quote. It can hold
 *   commas and line breaks, kept as they are. After the closing quote only `,`, a line break, or
 *   the end may follow.
 * - A quote inside an unquoted field is an error.
 * - Every cell is kept as plain text. Nothing is trimmed, converted, or evaluated, so cells that
 *   start with `=`, `+`, `-`, or `@` stay plain text.
 * - Hard limits on bytes, records, cells per record, and cell length stop the file at once.
 * Linear in the input length. Never throws: the result says what went wrong and on which line.
 */
export function parseCsv(text: string, limits: CsvLimits = CSV_LIMITS): CsvResult {
  if (utf8ByteLength(text, limits.maxBytes) > limits.maxBytes) {
    return {
      ok: false,
      error: issue('FILE_TOO_LARGE', 'The file is larger than the import limit'),
    };
  }
  try {
    return { ok: true, records: readRecords(text, limits) };
  } catch (error) {
    if (error instanceof CsvStop) return { ok: false, error: error.issue };
    throw error;
  }
}

/** A cursor over the text: the index of the next character and the line it is on. */
class CsvCursor {
  i: number;
  line = 1;

  constructor(
    readonly text: string,
    readonly limits: CsvLimits,
  ) {
    this.i = text.length > 0 && text.charCodeAt(0) === BOM ? 1 : 0;
  }

  get done(): boolean {
    return this.i >= this.text.length;
  }

  /**
   * Takes the text up to the quote at `close` into `parts`, and a quote for a doubled one.
   * Returns the length taken, and whether the quote was doubled (the cell goes on).
   */
  private takeQuoted(close: number, parts: string[]): { length: number; escaped: boolean } {
    const { text } = this;
    const chunk = text.slice(this.i, close);
    for (let k = 0; k < chunk.length; k++) if (chunk.charCodeAt(k) === LF) this.line += 1;
    parts.push(chunk);
    const escaped = text.charCodeAt(close + 1) === QUOTE;
    if (escaped) parts.push('"');
    this.i = close + (escaped ? 2 : 1);
    return { length: chunk.length + (escaped ? 1 : 0), escaped };
  }

  /** Reads a quoted cell from its opening quote, up to the character after the closing one. */
  quotedCell(recordLine: number, column: number): string {
    const parts: string[] = [];
    let length = 0;
    let escaped = true;
    this.i += 1;
    while (escaped) {
      const close = this.text.indexOf('"', this.i);
      if (close === -1) {
        stop('UNTERMINATED_QUOTE', 'A quoted cell has no closing quote', recordLine, column);
      }
      const taken = this.takeQuoted(close, parts);
      length += taken.length;
      escaped = taken.escaped;
      if (length > this.limits.maxCellLength) {
        stop('CELL_TOO_LONG', 'A cell is longer than the import limit', recordLine, column);
      }
    }
    this.afterQuote(column);
    return parts.join('');
  }

  /** After the closing quote only a comma, a line break, or the end may follow. */
  private afterQuote(column: number): void {
    if (this.done) return;
    const next = this.text.charCodeAt(this.i);
    if (next !== COMMA && next !== CR && next !== LF) {
      stop('TEXT_AFTER_QUOTE', 'Text follows the closing quote of a cell', this.line, column);
    }
  }

  /** Reads a cell without quotes, up to a comma, a line break, or the end. */
  plainCell(recordLine: number, column: number): string {
    const { text } = this;
    const start = this.i;
    while (!this.done) {
      const code = text.charCodeAt(this.i);
      if (code === COMMA || code === CR || code === LF) break;
      if (code === QUOTE) {
        stop('STRAY_QUOTE', 'A quote appears inside a cell without quotes', this.line, column);
      }
      this.i += 1;
    }
    if (this.i - start > this.limits.maxCellLength) {
      stop('CELL_TOO_LONG', 'A cell is longer than the import limit', recordLine, column);
    }
    return text.slice(start, this.i);
  }

  /** Moves past the comma or line break after a cell. True when the record goes on. */
  afterCell(): boolean {
    if (this.done) return false;
    const code = this.text.charCodeAt(this.i);
    if (code === COMMA) {
      this.i += 1;
      return true;
    }
    if (code === CR && this.text.charCodeAt(this.i + 1) !== LF) {
      stop('BARE_CR', 'A line ends with a carriage return alone', this.line, null);
    }
    this.i += code === CR ? 2 : 1;
    this.line += 1;
    return false;
  }

  /** Reads one record from the start of a line. */
  record(): CsvRecord {
    const recordLine = this.line;
    const cells: string[] = [];
    for (;;) {
      const column = cells.length + 1;
      if (column > this.limits.maxColumns) {
        stop('TOO_MANY_COLUMNS', 'A row has more columns than the import limit', recordLine, null);
      }
      const quoted = !this.done && this.text.charCodeAt(this.i) === QUOTE;
      cells.push(quoted ? this.quotedCell(recordLine, column) : this.plainCell(recordLine, column));
      if (!this.afterCell()) break;
    }
    return { line: recordLine, cells };
  }
}

function readRecords(text: string, limits: CsvLimits): CsvRecord[] {
  const cursor = new CsvCursor(text, limits);
  const records: CsvRecord[] = [];
  while (!cursor.done) {
    const record = cursor.record();
    records.push(record);
    if (records.length > limits.maxRecords) {
      stop('TOO_MANY_ROWS', 'The file has more rows than the import limit', record.line, null);
    }
  }
  return records;
}
