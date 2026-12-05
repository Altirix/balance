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
 * Decodes file bytes as strict UTF-8. Returns null for invalid UTF-8 or for a file over the byte
 * limit. A leading byte order mark stays in the text; `parseCsv` removes it.
 */
export function decodeUtf8(bytes: Uint8Array, maxBytes = MAX_IMPORT_FILE_BYTES): string | null {
  if (bytes.length > maxBytes) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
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
 * Strict RFC 4180 reader (F13, M4-07). Rules:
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

function readRecords(text: string, limits: CsvLimits): CsvRecord[] {
  const n = text.length;
  let i = n > 0 && text.charCodeAt(0) === BOM ? 1 : 0;
  let line = 1;
  const records: CsvRecord[] = [];

  while (i < n) {
    const recordLine = line;
    const cells: string[] = [];
    for (;;) {
      const column = cells.length + 1;
      if (column > limits.maxColumns) {
        stop('TOO_MANY_COLUMNS', 'A row has more columns than the import limit', recordLine, null);
      }
      let cell: string;
      if (i < n && text.charCodeAt(i) === QUOTE) {
        const parts: string[] = [];
        let length = 0;
        i += 1;
        for (;;) {
          const close = text.indexOf('"', i);
          if (close === -1) {
            stop('UNTERMINATED_QUOTE', 'A quoted cell has no closing quote', recordLine, column);
          }
          const chunk = text.slice(i, close);
          for (let k = 0; k < chunk.length; k++) if (chunk.charCodeAt(k) === LF) line += 1;
          length += chunk.length;
          parts.push(chunk);
          if (text.charCodeAt(close + 1) === QUOTE) {
            parts.push('"');
            length += 1;
            i = close + 2;
          } else {
            i = close + 1;
          }
          if (length > limits.maxCellLength) {
            stop('CELL_TOO_LONG', 'A cell is longer than the import limit', recordLine, column);
          }
          if (i === close + 1) break;
        }
        cell = parts.join('');
        if (i < n) {
          const next = text.charCodeAt(i);
          if (next !== COMMA && next !== CR && next !== LF) {
            stop('TEXT_AFTER_QUOTE', 'Text follows the closing quote of a cell', line, column);
          }
        }
      } else {
        const start = i;
        while (i < n) {
          const code = text.charCodeAt(i);
          if (code === COMMA || code === CR || code === LF) break;
          if (code === QUOTE) {
            stop('STRAY_QUOTE', 'A quote appears inside a cell without quotes', line, column);
          }
          i += 1;
        }
        if (i - start > limits.maxCellLength) {
          stop('CELL_TOO_LONG', 'A cell is longer than the import limit', recordLine, column);
        }
        cell = text.slice(start, i);
      }
      cells.push(cell);
      if (i >= n) break;
      const code = text.charCodeAt(i);
      if (code === COMMA) {
        i += 1;
        continue;
      }
      if (code === CR) {
        if (text.charCodeAt(i + 1) !== LF) {
          stop('BARE_CR', 'A line ends with a carriage return alone', line, null);
        }
        i += 2;
      } else {
        i += 1;
      }
      line += 1;
      break;
    }
    records.push({ line: recordLine, cells });
    if (records.length > limits.maxRecords) {
      stop('TOO_MANY_ROWS', 'The file has more rows than the import limit', recordLine, null);
    }
  }
  return records;
}
