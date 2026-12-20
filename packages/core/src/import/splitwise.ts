import { IsoDate } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../money/currency';
import { CSV_LIMITS, readAmount, readCsvFile, readRows, rowError } from './csv';
import type { CsvLimits, CsvRecord, FileFailure } from './csv';
import { issue, type FileIssueCode, type ImportIssue, type RowIssueCode } from './issues';

/** The five fixed columns of a Splitwise group export, in order. */
const SPLITWISE_FIXED_COLUMNS = ['Date', 'Description', 'Category', 'Cost', 'Currency'];

/** A member column (or, for Settle Up, a name) of the file. */
export interface SplitwiseMember {
  /** 0-based index among the members. */
  readonly index: number;
  /** 1-based CSV column. */
  readonly column: number;
  readonly name: string;
}

/** One expense or payment row. Amounts are minor units of `currency`. */
export interface SplitwiseRow {
  readonly line: number;
  readonly date: string;
  readonly description: string;
  readonly category: string;
  readonly kind: 'expense' | 'payment';
  readonly cost: number;
  readonly currency: string;
  /** Net amount of each member (+ is owed, - owes), in member order. Sums to 0. */
  readonly nets: readonly number[];
}

/** One "Total balance" row: the balance of each member in one currency. */
interface SplitwiseTotal {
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

/** True when the trimmed cell equals `word` without case. */
const cellIs = (cell: string | undefined, word: string) =>
  (cell ?? '').trim().toLowerCase() === word.toLowerCase();

/** True when a header starts with the fixed columns and has a member column. */
export function isSplitwiseHeader(cells: readonly string[]): boolean {
  return (
    cells.length > SPLITWISE_FIXED_COLUMNS.length &&
    SPLITWISE_FIXED_COLUMNS.every((name, i) => cellIs(cells[i], name))
  );
}

function currencyOf(record: CsvRecord): string {
  const code = (record.cells[4] ?? '').trim();
  if (!isCurrencyCode(code)) {
    rowError('CURRENCY_UNKNOWN', 'The currency is not a known ISO 4217 code', record.line, 5);
  }
  return code;
}

/** The amount of each member column (from column 6), in minor units of the row currency. */
function memberAmounts(record: CsvRecord, exponent: number, memberCount: number): number[] {
  return Array.from({ length: memberCount }, (_, m) =>
    readAmount(record.cells[5 + m] ?? '', exponent, record.line, 6 + m),
  );
}

function readTotal(record: CsvRecord, memberCount: number, seen: Set<string>): SplitwiseTotal {
  const currency = currencyOf(record);
  if (seen.has(currency)) {
    rowError('DUPLICATE_TOTAL', 'A currency has a second total balance row', record.line, null);
  }
  const balances = memberAmounts(record, currencyExponent(currency), memberCount);
  seen.add(currency);
  return { line: record.line, currency, balances };
}

function readRow(record: CsvRecord, memberCount: number): SplitwiseRow {
  const { cells, line } = record;
  const date = (cells[0] ?? '').trim();
  if (!IsoDate.safeParse(date).success) {
    rowError('DATE_INVALID', 'The date is not a valid YYYY-MM-DD date', line, 1);
  }
  const currency = currencyOf(record);
  const exponent = currencyExponent(currency);
  const cost = readAmount(cells[3] ?? '', exponent, line, 4);
  const nets = memberAmounts(record, exponent, memberCount);
  if (nets.reduce((sum, v) => sum + BigInt(v), 0n) !== 0n) {
    rowError('NETS_NOT_ZERO_SUM', 'The member amounts of a row do not sum to 0', line, null);
  }
  const category = cells[2] ?? '';
  const kind = cellIs(category, 'Payment') ? 'payment' : 'expense';
  return { line, date, description: cells[1] ?? '', category, kind, cost, currency, nets };
}

/** The member columns of a valid header, or the file issue. */
function readMembers(header: CsvRecord): SplitwiseMember[] | ImportIssue<FileIssueCode> {
  if (!isSplitwiseHeader(header.cells)) {
    return issue(
      'HEADER_INVALID',
      'The header is not Date, Description, Category, Cost, Currency, then member names',
      header.line,
    );
  }
  const members: SplitwiseMember[] = [];
  for (let c = SPLITWISE_FIXED_COLUMNS.length; c < header.cells.length; c++) {
    const name = (header.cells[c] ?? '').trim();
    if (name === '') {
      return issue('MEMBER_NAME_EMPTY', 'A member column has no name', header.line, c + 1);
    }
    members.push({ index: members.length, column: c + 1, name });
  }
  return members;
}

/**
 * Reads a Splitwise group export (F13): a header of Date, Description, Category, Cost, Currency
 * and one column per member; one row per expense or payment with each member's net (+ owed,
 * - owes); one "Total balance" row per currency. Blank rows are ignored. A CSV or header problem
 * stops the file; a problem in one row leaves it out as a row error (the plan blocks on those),
 * up to `MAX_IMPORT_ROW_ERRORS`. Text stays plain text. Never throws.
 */
export function parseSplitwiseCsv(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): { readonly ok: true; readonly file: SplitwiseFile } | FileFailure {
  const csv = readCsvFile(input, limits);
  if (!csv.ok) return csv;
  const { header } = csv;
  const members = readMembers(header);
  if (!Array.isArray(members)) return { ok: false, error: members };

  const rows: SplitwiseRow[] = [];
  const totals: SplitwiseTotal[] = [];
  const rowErrors: ImportIssue<RowIssueCode>[] = [];
  const seenTotals = new Set<string>();
  const failure = readRows(csv.body, rowErrors, (record) => {
    if (record.cells.length !== header.cells.length) {
      const message = 'The row has a different number of columns than the header';
      rowError('COLUMN_COUNT', message, record.line, null);
    }
    if (cellIs(record.cells[1], 'Total balance')) {
      totals.push(readTotal(record, members.length, seenTotals));
    } else rows.push(readRow(record, members.length));
    return null;
  });
  return failure ?? { ok: true, file: { members, rows, totals, rowErrors } };
}
