import { MAX_IMPORT_ROW_ERRORS } from '@balance/schema';
import { parseDecimalMinor } from './decimal';
import { decodeText, parseCsv, type CsvLimits, type CsvRecord } from './csv';
import { issue, type FileIssueCode, type ImportIssue, type RowIssueCode } from './issues';

/** A problem that stops the whole file. */
export interface FileFailure {
  readonly ok: false;
  readonly error: ImportIssue<FileIssueCode>;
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

const AMOUNT_MESSAGES: Record<
  'AMOUNT_INVALID' | 'AMOUNT_TOO_PRECISE' | 'AMOUNT_TOO_LARGE',
  string
> = {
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

export function isBlank(record: CsvRecord): boolean {
  return record.cells.every((c) => c.trim() === '');
}

/** The file text: the string itself, or the bytes read as strict UTF-8 within the byte limit. */
export function decodeInput(
  input: string | Uint8Array,
  limits: CsvLimits,
): string | ImportIssue<FileIssueCode> {
  if (typeof input === 'string') return input;
  if (input.length > limits.maxBytes) {
    return issue('FILE_TOO_LARGE', 'The file is larger than the import limit');
  }
  const decoded = decodeText(input, limits.maxBytes);
  return decoded ?? issue('FILE_NOT_UTF8', 'The file is not valid UTF-8 or UTF-16 text');
}

/** The non-blank records of an import file, split into the header and the rows after it. */
export type CsvFileResult =
  | { readonly ok: true; readonly header: CsvRecord; readonly body: readonly CsvRecord[] }
  | FileFailure;

/** Decodes and parses an import file and finds its header (the first non-blank record). */
export function readCsvFile(input: string | Uint8Array, limits: CsvLimits): CsvFileResult {
  const text = decodeInput(input, limits);
  if (typeof text !== 'string') return { ok: false, error: text };
  const csv = parseCsv(text, limits);
  if (!csv.ok) return csv;
  const records = csv.records.filter((r) => !isBlank(r));
  const header = records[0];
  if (header === undefined) {
    return { ok: false, error: issue('FILE_EMPTY', 'The file has no header row') };
  }
  return { ok: true, header, body: records.slice(1) };
}

/**
 * Reads each row with `read`. A `RowStop` leaves the row out and adds its row error; past
 * `MAX_IMPORT_ROW_ERRORS` row errors the file stops. `read` may also stop the file by returning
 * a file issue. Null when every row was read or left out.
 */
export function readRows(
  body: readonly CsvRecord[],
  rowErrors: ImportIssue<RowIssueCode>[],
  read: (record: CsvRecord) => ImportIssue<FileIssueCode> | null,
): FileFailure | null {
  for (const record of body) {
    try {
      const stop = read(record);
      if (stop !== null) return { ok: false, error: stop };
    } catch (error) {
      if (!(error instanceof RowStop)) throw error;
      rowErrors.push(error.issue);
      if (rowErrors.length > MAX_IMPORT_ROW_ERRORS) {
        return {
          ok: false,
          error: issue(
            'TOO_MANY_ROW_ERRORS',
            'The file has too many rows with problems',
            record.line,
          ),
        };
      }
    }
  }
  return null;
}
