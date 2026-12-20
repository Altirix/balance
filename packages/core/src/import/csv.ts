import {
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROW_ERRORS,
  MAX_IMPORT_ROWS,
} from '@balance/schema';
import { parseDecimalMinor } from '../money/parse-format';
import { issue, type FileIssueCode, type ImportIssue, type RowIssueCode } from './issues';

/** Hard limits of the CSV reader: UTF-8 bytes, records (blank ones too), cells, UTF-16 units. */
export interface CsvLimits {
  readonly maxBytes: number;
  readonly maxRecords: number;
  readonly maxColumns: number;
  readonly maxCellLength: number;
}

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

/** A problem that stops the whole file. */
export interface FileFailure {
  readonly ok: false;
  readonly error: ImportIssue<FileIssueCode>;
}

type CsvResult = { readonly ok: true; readonly records: readonly CsvRecord[] } | FileFailure;

const QUOTE = 0x22;
const COMMA = 0x2c;
const CR = 0x0d;
const LF = 0x0a;
const BOM = 0xfeff;

/** UTF-8 bytes of `text`, counted until past `limit`. A lone surrogate counts 3, like U+FFFD. */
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
 * Strict UTF-8, or strict UTF-16 after a UTF-16 byte order mark (Settle Up's "Export to CSV"
 * writes UTF-16 LE). Null for invalid text or a file over the byte limit. The mark stays in the
 * text; `parseCsv` removes it.
 */
export function decodeText(bytes: Uint8Array, maxBytes = MAX_IMPORT_FILE_BYTES): string | null {
  if (bytes.length > maxBytes) return null;
  const [a, b] = bytes;
  const encoding =
    a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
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
 * Strict RFC 4180 reader (F13): `,` separates fields; records end with CRLF or LF (a CR alone is
 * an error); a quoted field may hold commas, line breaks and `""`, and only `,`, a line break or
 * the end may follow its closing quote; a quote inside an unquoted field is an error. Cells are
 * kept as plain text, never trimmed or evaluated, so `=1+1` stays text. Hard limits stop the
 * file at once. Linear in the input; never throws.
 */
export function parseCsv(text: string, limits: CsvLimits = CSV_LIMITS): CsvResult {
  if (utf8ByteLength(text, limits.maxBytes) > limits.maxBytes) {
    return {
      ok: false,
      error: issue('FILE_TOO_LARGE', 'The file is larger than the import limit'),
    };
  }
  try {
    const cursor = new CsvCursor(text, limits);
    const records: CsvRecord[] = [];
    while (!cursor.done) {
      const record = cursor.record();
      records.push(record);
      if (records.length > limits.maxRecords) {
        stop('TOO_MANY_ROWS', 'The file has more rows than the import limit', record.line, null);
      }
    }
    return { ok: true, records };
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

  /** Takes the text up to the quote at `close`; a doubled quote adds one quote and goes on. */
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
    if (!this.done && !this.atCellEnd()) {
      stop('TEXT_AFTER_QUOTE', 'Text follows the closing quote of a cell', this.line, column);
    }
    return parts.join('');
  }

  private atCellEnd(): boolean {
    const code = this.text.charCodeAt(this.i);
    return code === COMMA || code === CR || code === LF;
  }

  plainCell(recordLine: number, column: number): string {
    const start = this.i;
    while (!this.done && !this.atCellEnd()) {
      if (this.text.charCodeAt(this.i) === QUOTE) {
        stop('STRAY_QUOTE', 'A quote appears inside a cell without quotes', this.line, column);
      }
      this.i += 1;
    }
    if (this.i - start > this.limits.maxCellLength) {
      stop('CELL_TOO_LONG', 'A cell is longer than the import limit', recordLine, column);
    }
    return this.text.slice(start, this.i);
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

/** Thrown by a row reader to leave the row out with a row error. */
class RowStop extends Error {
  constructor(readonly issue: ImportIssue<RowIssueCode>) {
    super(issue.message);
  }
}

export function rowError(
  code: RowIssueCode,
  message: string,
  line: number,
  column: number | null,
): never {
  throw new RowStop(issue(code, message, line, column));
}

const AMOUNT_MESSAGES = {
  AMOUNT_INVALID: 'An amount is not a plain decimal number',
  AMOUNT_TOO_PRECISE: 'An amount has more decimals than its currency',
  AMOUNT_TOO_LARGE: 'An amount is larger than the money limit',
};

/** An amount cell in minor units; a row error when it is not a usable amount. */
export function readAmount(cell: string, exponent: number, line: number, column: number): number {
  const result = parseDecimalMinor(cell, exponent);
  if (!result.ok) rowError(result.problem, AMOUNT_MESSAGES[result.problem], line, column);
  return result.value;
}

/** The records of an import file (string, or bytes as strict UTF-8 or UTF-16), or why not. */
function readRecords(input: string | Uint8Array, limits: CsvLimits): CsvResult {
  if (typeof input === 'string') return parseCsv(input, limits);
  if (input.length > limits.maxBytes) {
    return {
      ok: false,
      error: issue('FILE_TOO_LARGE', 'The file is larger than the import limit'),
    };
  }
  const text = decodeText(input, limits.maxBytes);
  if (text === null) {
    return {
      ok: false,
      error: issue('FILE_NOT_UTF8', 'The file is not valid UTF-8 or UTF-16 text'),
    };
  }
  return parseCsv(text, limits);
}

const isBlank = (record: CsvRecord) => record.cells.every((c) => c.trim() === '');

/** First non-blank record of a file, or null when the CSV layer stops or the file is empty. */
export function firstRecord(input: string | Uint8Array, limits: CsvLimits): CsvRecord | null {
  const csv = readRecords(input, limits);
  return csv.ok ? (csv.records.find((r) => !isBlank(r)) ?? null) : null;
}

/** The non-blank records of an import file: the header (the first one) and the rows after it. */
export function readCsvFile(
  input: string | Uint8Array,
  limits: CsvLimits,
): { readonly ok: true; readonly header: CsvRecord; readonly body: CsvRecord[] } | FileFailure {
  const csv = readRecords(input, limits);
  if (!csv.ok) return csv;
  const [header, ...body] = csv.records.filter((r) => !isBlank(r));
  if (header === undefined) {
    return { ok: false, error: issue('FILE_EMPTY', 'The file has no header row') };
  }
  return { ok: true, header, body };
}

/**
 * Reads each row with `read`. A `RowStop` leaves the row out with its row error; past
 * `MAX_IMPORT_ROW_ERRORS` the file stops, as it does when `read` returns a file issue.
 */
export function readRows(
  body: readonly CsvRecord[],
  rowErrors: ImportIssue<RowIssueCode>[],
  read: (record: CsvRecord) => ImportIssue<FileIssueCode> | null,
): FileFailure | null {
  for (const record of body) {
    try {
      const failed = read(record);
      if (failed !== null) return { ok: false, error: failed };
    } catch (error) {
      if (!(error instanceof RowStop)) throw error;
      rowErrors.push(error.issue);
      if (rowErrors.length > MAX_IMPORT_ROW_ERRORS) {
        const message = 'The file has too many rows with problems';
        return { ok: false, error: issue('TOO_MANY_ROW_ERRORS', message, record.line) };
      }
    }
  }
  return null;
}
