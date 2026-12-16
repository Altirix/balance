import { IsoDate, MAX_IMPORT_ROW_ERRORS, MAX_MEMBERS_PER_GROUP } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { CSV_LIMITS, decodeUtf8, parseCsv, type CsvLimits, type CsvRecord } from '../csv';
import { parseDecimalMinor } from '../decimal';
import { issue, type FileIssueCode, type ImportIssue, type RowIssueCode } from '../issues';
import type { SplitwiseMember } from '../splitwise';

/**
 * Columns of a Settle Up "Export to CSV" file, as far as known (04 Algorithms section 11.2).
 * The format was NOT checked against a real export. Header names are matched without case,
 * spaces, and punctuation, and `&` reads as "and", so `Date & time`, `date and time`, and
 * `DATE_AND_TIME` are the same column.
 */
export const SETTLEUP_COLUMNS = [
  'whoPaid',
  'amount',
  'currency',
  'forWhom',
  'splitAmounts',
  'purpose',
  'category',
  'dateTime',
  'exchangeRate',
  'convertedAmount',
  'type',
  'receipt',
] as const;

/** One known Settle Up column. */
export type SettleUpColumn = (typeof SETTLEUP_COLUMNS)[number];

/** Columns that a file must have. The others are optional. */
export const SETTLEUP_REQUIRED_COLUMNS: readonly SettleUpColumn[] = [
  'whoPaid',
  'amount',
  'currency',
  'forWhom',
  'dateTime',
];

/** Header names (normalized) for each column. The first one is the expected name. */
const COLUMN_NAMES: Readonly<Record<SettleUpColumn, readonly string[]>> = {
  whoPaid: ['whopaid', 'paidby', 'payer', 'payers'],
  amount: ['amount', 'amounts'],
  currency: ['currency'],
  forWhom: ['forwhom', 'paidfor', 'participants'],
  splitAmounts: ['splitamounts', 'splitamount', 'shares'],
  purpose: ['purpose', 'description', 'title'],
  category: ['category'],
  dateTime: ['dateandtime', 'datetime', 'date'],
  exchangeRate: ['exchangerate', 'rate'],
  convertedAmount: ['convertedamount'],
  type: ['type'],
  receipt: ['receipt', 'receipturl'],
};

/** Separator of several names or amounts inside one cell. */
export const SETTLEUP_LIST_SEPARATOR = ';';

/** Kind of a Settle Up transaction. An empty `Type` cell reads as `expense`. */
export type SettleUpRowType = 'expense' | 'transfer' | 'income';

/** A Settle Up export that could be read. Rows with problems are left out and listed. */
export interface SettleUpFile {
  /** Union of the names in "Who paid" and "For whom", in order of first use. */
  readonly members: readonly SplitwiseMember[];
  readonly rows: readonly SettleUpRow[];
  readonly rowErrors: readonly ImportIssue<RowIssueCode>[];
  /** 1-based CSV column of each known column that the header has. */
  readonly columns: Readonly<Partial<Record<SettleUpColumn, number>>>;
  /** 1-based CSV columns that the header has but the importer does not know. Ignored. */
  readonly ignoredColumns: readonly number[];
}

/** One transaction. Amounts are integer minor units of `currency`, signed as in the file. */
export interface SettleUpRow {
  readonly line: number;
  /** `YYYY-MM-DD`: the date part as written. The time is dropped. */
  readonly date: string;
  readonly type: SettleUpRowType;
  /** Raw purpose text. Plain text, never evaluated. */
  readonly purpose: string;
  /** Raw category text, often one emoji. */
  readonly category: string;
  readonly currency: string;
  /** Member index of each payer, in file order. Unique. */
  readonly payers: readonly number[];
  /** Amount of each payer, same order. */
  readonly paid: readonly number[];
  /** Member index of each participant ("For whom"), in file order. Unique. */
  readonly participants: readonly number[];
  /** Split amount of each participant, same order; null when the cell is empty (equal split). */
  readonly splitAmounts: readonly number[] | null;
  /** Raw exchange rate text, trimmed; null when empty or the column is missing. */
  readonly exchangeRate: string | null;
  /** Raw converted amount text, trimmed; null when empty or the column is missing. */
  readonly convertedAmount: string | null;
  /** True when the receipt cell is not empty. The URL itself is never kept. */
  readonly hasReceipt: boolean;
}

/** Result of `parseSettleUpCsv`. */
export type SettleUpParseResult =
  | { readonly ok: true; readonly file: SettleUpFile }
  | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };

/** Normalized header name: lower case, `&` as "and", letters and digits only. */
export function normalHeader(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

/** Known column of a header cell, or null. */
function columnOf(cell: string): SettleUpColumn | null {
  const key = normalHeader(cell);
  for (const column of SETTLEUP_COLUMNS) {
    if (COLUMN_NAMES[column].includes(key)) return column;
  }
  return null;
}

/** Result of reading a header row. */
export type SettleUpHeader =
  | {
      readonly ok: true;
      readonly columns: Partial<Record<SettleUpColumn, number>>;
      readonly ignored: number[];
    }
  | { readonly ok: false };

/** Reads a header row: each known column at most once, and every required column present. */
export function readSettleUpHeader(cells: readonly string[]): SettleUpHeader {
  const columns: Partial<Record<SettleUpColumn, number>> = {};
  const ignored: number[] = [];
  for (let c = 0; c < cells.length; c++) {
    const column = columnOf(cells[c] ?? '');
    if (column === null) {
      ignored.push(c + 1);
      continue;
    }
    if (columns[column] !== undefined) return { ok: false };
    columns[column] = c + 1;
  }
  if (!SETTLEUP_REQUIRED_COLUMNS.every((c) => columns[c] !== undefined)) return { ok: false };
  return { ok: true, columns, ignored };
}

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

const AMOUNT_MESSAGES: Record<
  'AMOUNT_INVALID' | 'AMOUNT_TOO_PRECISE' | 'AMOUNT_TOO_LARGE',
  string
> = {
  AMOUNT_INVALID: 'An amount is not a plain decimal number',
  AMOUNT_TOO_PRECISE: 'An amount has more decimals than its currency',
  AMOUNT_TOO_LARGE: 'An amount is larger than the money limit',
};

/**
 * Date of a "Date & time" cell. Accepted: `YYYY-MM-DD`, `YYYY-MM-DD HH:mm`, `YYYY-MM-DD HH:mm:ss`,
 * and ISO forms with `T`, fractions of a second, and `Z` or an offset. The date part is kept as
 * written; the time and the offset are dropped (no shift to another day). Null when not valid.
 */
export function settleUpDate(cell: string): string | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      cell.trim(),
    );
  if (match === null) return null;
  const date = match[1] as string;
  if (!IsoDate.safeParse(date).success) return null;
  const [h, m, s] = [match[2], match[3], match[4]].map((v) => (v === undefined ? 0 : Number(v)));
  if ((h as number) > 23 || (m as number) > 59 || (s as number) > 59) return null;
  return date;
}

/** Splits a list cell at `;` and trims each item. An empty cell gives an empty list. */
function listOf(cell: string): string[] {
  if (cell.trim() === '') return [];
  return cell.split(SETTLEUP_LIST_SEPARATOR).map((item) => item.trim());
}

class Members {
  readonly list: SplitwiseMember[] = [];
  private readonly byName = new Map<string, number>();

  /** Index of a name; adds it on first use. Names are compared after NFC and trimming. */
  indexOf(name: string, column: number): number {
    const key = name.normalize('NFC');
    const found = this.byName.get(key);
    if (found !== undefined) return found;
    const index = this.list.length;
    this.byName.set(key, index);
    this.list.push({ index, column, name: key });
    return index;
  }
}

interface Reader {
  readonly columns: Partial<Record<SettleUpColumn, number>>;
  readonly record: CsvRecord;
}

function cellOf(r: Reader, column: SettleUpColumn): string {
  const at = r.columns[column];
  return at === undefined ? '' : (r.record.cells[at - 1] ?? '');
}

function optional(r: Reader, column: SettleUpColumn): string | null {
  const text = cellOf(r, column).trim();
  return text === '' ? null : text;
}

function namesOf(r: Reader, column: 'whoPaid' | 'forWhom'): string[] {
  const at = r.columns[column] as number;
  const names = listOf(cellOf(r, column));
  if (names.length === 0) {
    rowError('LIST_INVALID', 'A row has no name in Who paid or For whom', r.record.line, at);
  }
  if (names.some((n) => n === '')) {
    rowError('LIST_INVALID', 'A list of names has an empty item', r.record.line, at);
  }
  if (new Set(names.map((n) => n.normalize('NFC'))).size !== names.length) {
    rowError('LIST_INVALID', 'A name appears twice in one list', r.record.line, at);
  }
  return names;
}

function amountsOf(r: Reader, column: 'amount' | 'splitAmounts', exponent: number): number[] {
  const at = r.columns[column] as number;
  return listOf(cellOf(r, column)).map((item) => {
    const result = parseDecimalMinor(item, exponent);
    if (!result.ok) rowError(result.problem, AMOUNT_MESSAGES[result.problem], r.record.line, at);
    return result.value;
  });
}

function signOf(values: readonly number[]): number {
  let sign = 0;
  for (const v of values) {
    if (v === 0) continue;
    const s = v > 0 ? 1 : -1;
    if (sign !== 0 && s !== sign) return Number.NaN;
    sign = s;
  }
  return sign;
}

function readRow(r: Reader, members: Members): SettleUpRow {
  const line = r.record.line;
  const date = settleUpDate(cellOf(r, 'dateTime'));
  if (date === null) {
    rowError(
      'DATE_INVALID',
      'The date is not a valid date and time',
      line,
      r.columns.dateTime ?? null,
    );
  }
  const typeText = cellOf(r, 'type').trim().toLowerCase();
  const type: SettleUpRowType | null =
    typeText === ''
      ? 'expense'
      : ((['expense', 'transfer', 'income'] as const).find((t) => t === typeText) ?? null);
  if (type === null) {
    rowError(
      'TYPE_UNKNOWN',
      'The type is not expense, transfer, or income',
      line,
      r.columns.type ?? null,
    );
  }
  const currency = cellOf(r, 'currency').trim();
  if (!isCurrencyCode(currency)) {
    rowError(
      'CURRENCY_UNKNOWN',
      'The currency is not a known ISO 4217 code',
      line,
      r.columns.currency ?? null,
    );
  }
  const exponent = currencyExponent(currency);
  const payerNames = namesOf(r, 'whoPaid');
  const participantNames = namesOf(r, 'forWhom');
  const paid = amountsOf(r, 'amount', exponent);
  if (paid.length !== payerNames.length) {
    rowError(
      'LIST_INVALID',
      'The amounts do not match the payers one to one',
      line,
      r.columns.amount ?? null,
    );
  }
  const split = amountsOf(r, 'splitAmounts', exponent);
  if (split.length !== 0 && split.length !== participantNames.length) {
    rowError(
      'LIST_INVALID',
      'The split amounts do not match the people in For whom one to one',
      line,
      r.columns.splitAmounts ?? null,
    );
  }
  const paidSign = signOf(paid);
  const splitSign = signOf(split);
  if (Number.isNaN(paidSign) || Number.isNaN(splitSign) || paidSign * splitSign < 0) {
    rowError('AMOUNT_SIGNS_MIXED', 'A row mixes positive and negative amounts', line, null);
  }
  if (paidSign !== 0 && split.length !== 0 && splitSign === 0) {
    rowError(
      'SPLIT_INVALID',
      'All split amounts are 0 but the amount is not',
      line,
      r.columns.splitAmounts ?? null,
    );
  }
  return {
    line,
    date,
    type,
    purpose: cellOf(r, 'purpose'),
    category: cellOf(r, 'category'),
    currency,
    payers: payerNames.map((n) => members.indexOf(n, r.columns.whoPaid as number)),
    paid,
    participants: participantNames.map((n) => members.indexOf(n, r.columns.forWhom as number)),
    splitAmounts: split.length === 0 ? null : split,
    exchangeRate: optional(r, 'exchangeRate'),
    convertedAmount: optional(r, 'convertedAmount'),
    hasReceipt: optional(r, 'receipt') !== null,
  };
}

function decode(
  input: string | Uint8Array,
  limits: CsvLimits,
): string | ImportIssue<FileIssueCode> {
  if (typeof input === 'string') return input;
  if (input.length > limits.maxBytes) {
    return issue('FILE_TOO_LARGE', 'The file is larger than the import limit');
  }
  const decoded = decodeUtf8(input, limits.maxBytes);
  return decoded ?? issue('FILE_NOT_UTF8', 'The file is not valid UTF-8 text');
}

/** First non-blank record of a CSV text, or null when the CSV layer stops or the file is empty. */
export function firstRecord(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): CsvRecord | null {
  const text = decode(input, limits);
  if (typeof text !== 'string') return null;
  const csv = parseCsv(text, limits);
  if (!csv.ok) return null;
  return csv.records.find((r) => !isBlank(r)) ?? null;
}

/**
 * Reads a Settle Up "Export to CSV" file (F13, 04 Algorithms section 11). Shape: a header row,
 * then one row for each transaction. Several payers or participants are separated by `;` in one
 * cell, with amounts in the same order in `Amount` and `Split amounts`.
 *
 * The CSV layer, the byte and row limits, and the never-evaluate rule are the ones of the
 * Splitwise reader. The header must name Who paid, Amount, Currency, For whom, and Date & time;
 * Split amounts, Purpose, Category, Exchange rate, Converted amount, Type, and Receipt are
 * optional; unknown columns are listed in `ignoredColumns`. A problem in one row leaves the row
 * out with a row error. Members are the union of the names, at most `MAX_MEMBERS_PER_GROUP`.
 * The format was not checked against a real export. Never throws.
 */
export function parseSettleUpCsv(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): SettleUpParseResult {
  const text = decode(input, limits);
  if (typeof text !== 'string') return { ok: false, error: text };
  const csv = parseCsv(text, limits);
  if (!csv.ok) return csv;

  const records = csv.records.filter((r) => !isBlank(r));
  const header = records[0];
  if (header === undefined) {
    return { ok: false, error: issue('FILE_EMPTY', 'The file has no header row') };
  }
  const read = readSettleUpHeader(header.cells);
  if (!read.ok) {
    return {
      ok: false,
      error: issue(
        'HEADER_INVALID',
        'The header does not have each of Who paid, Amount, Currency, For whom, and Date & time once',
        header.line,
      ),
    };
  }
  const { columns, ignored } = read;
  const members = new Members();
  const rows: SettleUpRow[] = [];
  const rowErrors: ImportIssue<RowIssueCode>[] = [];
  const lastRequired = Math.max(...SETTLEUP_REQUIRED_COLUMNS.map((c) => columns[c] as number));
  for (const record of records.slice(1)) {
    try {
      const width = record.cells.length;
      if (width > header.cells.length || width < lastRequired) {
        rowError(
          'COLUMN_COUNT',
          'The row has a different number of columns than the header',
          record.line,
          null,
        );
      }
      rows.push(readRow({ columns, record }, members));
      if (members.list.length > MAX_MEMBERS_PER_GROUP) {
        return {
          ok: false,
          error: issue(
            'TOO_MANY_MEMBERS',
            'The file has more people than a group can have',
            record.line,
          ),
        };
      }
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
  return {
    ok: true,
    file: { members: members.list, rows, rowErrors, columns, ignoredColumns: ignored },
  };
}
