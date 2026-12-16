import { IsoDate, MAX_IMPORT_ROW_ERRORS } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../money/currency';
import { CSV_LIMITS, decodeUtf8, parseCsv, type CsvLimits, type CsvRecord } from './csv';
import { parseDecimalMinor } from './decimal';
import { issue, type FileIssueCode, type ImportIssue, type RowIssueCode } from './issues';

/** The five fixed columns of a Splitwise group export, in order. */
export const SPLITWISE_FIXED_COLUMNS = ['Date', 'Description', 'Category', 'Cost', 'Currency'];

/** Description of the Splitwise row that holds each member's total balance in one currency. */
export const SPLITWISE_TOTAL_LABEL = 'Total balance';

/** Category of a Splitwise payment row ("A paid B"). */
export const SPLITWISE_PAYMENT_CATEGORY = 'Payment';

/** One member column of the export. */
export interface SplitwiseMember {
  /** 0-based index among the member columns. */
  readonly index: number;
  /** 1-based CSV column number. */
  readonly column: number;
  /** Name from the header with spaces around it removed. Plain text, never evaluated. */
  readonly name: string;
}

/** One expense or payment row. Amounts are integer minor units of `currency`. */
export interface SplitwiseRow {
  readonly line: number;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** Raw description text. Plain text, never evaluated. */
  readonly description: string;
  /** Raw category text. */
  readonly category: string;
  /** `payment` when the category is "Payment". */
  readonly kind: 'expense' | 'payment';
  readonly cost: number;
  readonly currency: string;
  /** Net amount of each member column (+ is owed, - owes), in member order. Sums to 0. */
  readonly nets: readonly number[];
}

/** One "Total balance" row: the balance of each member column in one currency. */
export interface SplitwiseTotal {
  readonly line: number;
  readonly currency: string;
  readonly balances: readonly number[];
}

/** A Splitwise export that could be read. Rows with problems are left out and listed. */
export interface SplitwiseFile {
  readonly members: readonly SplitwiseMember[];
  readonly rows: readonly SplitwiseRow[];
  readonly totals: readonly SplitwiseTotal[];
  readonly rowErrors: readonly ImportIssue<RowIssueCode>[];
}

/** Result of `parseSplitwiseCsv`. */
export type SplitwiseParseResult =
  | { readonly ok: true; readonly file: SplitwiseFile }
  | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };

class RowStop extends Error {
  constructor(readonly issue: ImportIssue<RowIssueCode>) {
    super(issue.message);
  }
}

function rowError(code: RowIssueCode, message: string, line: number, column: number | null): never {
  throw new RowStop(issue(code, message, line, column));
}

function isBlank(record: CsvRecord): boolean {
  return record.cells.every((c) => c.trim() === '');
}

function headerMatches(cells: readonly string[]): boolean {
  return SPLITWISE_FIXED_COLUMNS.every(
    (name, i) => (cells[i] ?? '').trim().toLowerCase() === name.toLowerCase(),
  );
}

const AMOUNT_MESSAGES: Record<
  'AMOUNT_INVALID' | 'AMOUNT_TOO_PRECISE' | 'AMOUNT_TOO_LARGE',
  string
> = {
  AMOUNT_INVALID: 'An amount is not a plain decimal number',
  AMOUNT_TOO_PRECISE: 'An amount has more decimals than its currency',
  AMOUNT_TOO_LARGE: 'An amount is larger than the money limit',
};

function amount(cell: string, exponent: number, line: number, column: number): number {
  const result = parseDecimalMinor(cell, exponent);
  if (!result.ok) rowError(result.problem, AMOUNT_MESSAGES[result.problem], line, column);
  return result.value;
}

function currencyOf(record: CsvRecord): string {
  const code = (record.cells[4] ?? '').trim();
  if (!isCurrencyCode(code)) {
    rowError('CURRENCY_UNKNOWN', 'The currency is not a known ISO 4217 code', record.line, 5);
  }
  return code;
}

function netsOf(record: CsvRecord, exponent: number, memberCount: number): number[] {
  const nets: number[] = [];
  let sum = 0n;
  for (let m = 0; m < memberCount; m++) {
    const column = 6 + m;
    const value = amount(record.cells[5 + m] ?? '', exponent, record.line, column);
    nets.push(value);
    sum += BigInt(value);
  }
  if (sum !== 0n) {
    rowError('NETS_NOT_ZERO_SUM', 'The member amounts of a row do not sum to 0', record.line, null);
  }
  return nets;
}

function readTotal(record: CsvRecord, memberCount: number, seen: Set<string>): SplitwiseTotal {
  const currency = currencyOf(record);
  if (seen.has(currency)) {
    rowError('DUPLICATE_TOTAL', 'A currency has a second total balance row', record.line, null);
  }
  const exponent = currencyExponent(currency);
  const balances: number[] = [];
  for (let m = 0; m < memberCount; m++) {
    balances.push(amount(record.cells[5 + m] ?? '', exponent, record.line, 6 + m));
  }
  seen.add(currency);
  return { line: record.line, currency, balances };
}

function readRow(record: CsvRecord, memberCount: number): SplitwiseRow {
  const cells = record.cells;
  const date = (cells[0] ?? '').trim();
  if (!IsoDate.safeParse(date).success) {
    rowError('DATE_INVALID', 'The date is not a valid YYYY-MM-DD date', record.line, 1);
  }
  const currency = currencyOf(record);
  const exponent = currencyExponent(currency);
  const cost = amount(cells[3] ?? '', exponent, record.line, 4);
  const nets = netsOf(record, exponent, memberCount);
  const category = cells[2] ?? '';
  const isPayment = category.trim().toLowerCase() === SPLITWISE_PAYMENT_CATEGORY.toLowerCase();
  return {
    line: record.line,
    date,
    description: cells[1] ?? '',
    category,
    kind: isPayment ? 'payment' : 'expense',
    cost,
    currency,
    nets,
  };
}

function isTotalRow(record: CsvRecord): boolean {
  return (record.cells[1] ?? '').trim().toLowerCase() === SPLITWISE_TOTAL_LABEL.toLowerCase();
}

/**
 * Reads a Splitwise group export (F13, M4-07). Shape: a header with Date, Description, Category,
 * Cost, Currency, then one column for each member; then one row for each expense or payment, with
 * each member's net amount for the row (+ the member is owed, - the member owes); then one
 * "Total balance" row for each currency. Blank rows are ignored.
 *
 * Input is the file text, or its bytes (strict UTF-8). A byte order mark is removed. The CSV
 * layer is strict RFC 4180 with hard limits (`CsvLimits`). A problem in the CSV layer or the
 * header stops the file. A problem in one row leaves that row out and adds a row error with its
 * line number; the import plan turns row errors into blockers. After `MAX_IMPORT_ROW_ERRORS` row
 * errors the file stops. Text cells stay plain text: nothing is evaluated. Never throws.
 */
export function parseSplitwiseCsv(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): SplitwiseParseResult {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else {
    if (input.length > limits.maxBytes) {
      return {
        ok: false,
        error: issue('FILE_TOO_LARGE', 'The file is larger than the import limit'),
      };
    }
    const decoded = decodeUtf8(input, limits.maxBytes);
    if (decoded === null) {
      return { ok: false, error: issue('FILE_NOT_UTF8', 'The file is not valid UTF-8 text') };
    }
    text = decoded;
  }
  const csv = parseCsv(text, limits);
  if (!csv.ok) return csv;

  const records = csv.records.filter((r) => !isBlank(r));
  const header = records[0];
  if (header === undefined) {
    return { ok: false, error: issue('FILE_EMPTY', 'The file has no header row') };
  }
  if (header.cells.length < SPLITWISE_FIXED_COLUMNS.length + 1 || !headerMatches(header.cells)) {
    return {
      ok: false,
      error: issue(
        'HEADER_INVALID',
        'The header is not Date, Description, Category, Cost, Currency, then member names',
        header.line,
      ),
    };
  }
  const members: SplitwiseMember[] = [];
  for (let c = SPLITWISE_FIXED_COLUMNS.length; c < header.cells.length; c++) {
    const name = (header.cells[c] ?? '').trim();
    if (name === '') {
      return {
        ok: false,
        error: issue('MEMBER_NAME_EMPTY', 'A member column has no name', header.line, c + 1),
      };
    }
    members.push({ index: members.length, column: c + 1, name });
  }

  const rows: SplitwiseRow[] = [];
  const totals: SplitwiseTotal[] = [];
  const rowErrors: ImportIssue<RowIssueCode>[] = [];
  const seenTotals = new Set<string>();
  for (const record of records.slice(1)) {
    try {
      if (record.cells.length !== header.cells.length) {
        rowError(
          'COLUMN_COUNT',
          'The row has a different number of columns than the header',
          record.line,
          null,
        );
      }
      if (isTotalRow(record)) totals.push(readTotal(record, members.length, seenTotals));
      else rows.push(readRow(record, members.length));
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
  return { ok: true, file: { members, rows, totals, rowErrors } };
}
