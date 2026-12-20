import { IsoDate, MAX_MEMBERS_PER_GROUP } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { CSV_LIMITS, firstRecord, readAmount, readCsvFile, readRows, rowError } from '../csv';
import type { CsvLimits, CsvRecord, FileFailure } from '../csv';
import { issue, type ImportIssue, type RowIssueCode } from '../issues';
import { isSplitwiseHeader, type SplitwiseMember } from '../splitwise';

/**
 * Header names of each Settle Up column (04 Algorithms section 11.2), normalized: lower case, `&`
 * as "and", letters and digits only, so `Date & time` and `DATE_AND_TIME` meet. The first name is
 * the expected one. Checked against a real export (Dec 2026): UTF-16 LE with a byte order mark,
 * every cell quoted, and a `Timezone` column (known, not used: the date is kept as written).
 */
const COLUMN_NAMES = {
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
  timeZone: ['timezone'],
} as const;

type SettleUpColumn = keyof typeof COLUMN_NAMES;

const REQUIRED_COLUMNS = ['whoPaid', 'amount', 'currency', 'forWhom', 'dateTime'] as const;

/** 1-based CSV column of each known column of a header: the required ones always. */
type HeaderColumns = Readonly<
  Record<(typeof REQUIRED_COLUMNS)[number], number> & Partial<Record<SettleUpColumn, number>>
>;

/** A Settle Up export that could be read. Rows with problems are left out and listed. */
export interface SettleUpFile {
  /** Union of the names in "Who paid" and "For whom", in order of first use. */
  readonly members: readonly SplitwiseMember[];
  readonly rows: readonly SettleUpRow[];
  readonly rowErrors: readonly ImportIssue<RowIssueCode>[];
  readonly columns: Readonly<Partial<Record<SettleUpColumn, number>>>;
  /** Columns the importer does not know. Ignored. */
  readonly ignoredColumns: readonly number[];
}

/** One transaction. Amounts are minor units of `currency`, signed as in the file. */
export interface SettleUpRow {
  readonly line: number;
  /** The date part as written; the time is dropped. */
  readonly date: string;
  readonly type: 'expense' | 'transfer' | 'income';
  readonly purpose: string;
  readonly category: string;
  readonly currency: string;
  /** Member index of each payer, unique, and the amount of each in the same order. */
  readonly payers: readonly number[];
  readonly paid: readonly number[];
  /** Member index of each participant ("For whom"), unique, and their split amounts. */
  readonly participants: readonly number[];
  /** Null when the cell is empty (equal split). */
  readonly splitAmounts: readonly number[] | null;
  /** Raw trimmed texts; null when empty or the column is missing. */
  readonly exchangeRate: string | null;
  readonly convertedAmount: string | null;
  /** The receipt URL itself is never kept. */
  readonly hasReceipt: boolean;
}

function columnOf(cell: string): SettleUpColumn | null {
  const key = cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
  const names: Readonly<Record<SettleUpColumn, readonly string[]>> = COLUMN_NAMES;
  return (
    Object.keys(names)
      .filter(isColumn)
      .find((c) => names[c].includes(key)) ?? null
  );
}

const isColumn = (key: string): key is SettleUpColumn => Object.hasOwn(COLUMN_NAMES, key);

const hasRequired = (columns: Partial<HeaderColumns>): columns is HeaderColumns =>
  REQUIRED_COLUMNS.every((c) => columns[c] !== undefined);

/** Reads a header row: each known column at most once, and every required column present. */
function readHeader(
  cells: readonly string[],
): { columns: HeaderColumns; ignored: number[] } | null {
  const columns: Partial<Record<SettleUpColumn, number>> = {};
  const ignored: number[] = [];
  for (const [c, cell] of cells.entries()) {
    const column = columnOf(cell);
    if (column === null) ignored.push(c + 1);
    else if (columns[column] !== undefined) return null;
    else columns[column] = c + 1;
  }
  return hasRequired(columns) ? { columns, ignored } : null;
}

/**
 * Which reader a file needs (04 Algorithms section 11.9), from its first non-blank record:
 * `unknown` also when the CSV layer stops (the reader then gives the exact problem).
 */
export function detectImportSource(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): 'splitwise' | 'settleup' | 'unknown' {
  const header = firstRecord(input, limits);
  if (header === null) return 'unknown';
  if (isSplitwiseHeader(header.cells)) return 'splitwise';
  return readHeader(header.cells) === null ? 'unknown' : 'settleup';
}

/**
 * Date of a "Date & time" cell: `YYYY-MM-DD`, with an optional time (`HH:mm`, seconds,
 * fractions, `T`, `Z` or an offset). The date is kept as written, never shifted. Null when invalid.
 */
export function settleUpDate(cell: string): string | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      cell.trim(),
    );
  if (match === null) return null;
  const [, date = '', h = '0', m = '0', s = '0'] = match;
  if (!IsoDate.safeParse(date).success) return null;
  if (Number(h) > 23 || Number(m) > 59 || Number(s) > 59) return null;
  return date;
}

/** Splits a list cell at `;` and trims each item. An empty cell gives an empty list. */
function listOf(cell: string): string[] {
  return cell.trim() === '' ? [] : cell.split(';').map((item) => item.trim());
}

/** Member index of each name, added on first use; names compare after NFC. */
class Members {
  readonly list: SplitwiseMember[] = [];
  private readonly byName = new Map<string, number>();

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

class RowReader {
  readonly line: number;

  constructor(
    readonly columns: HeaderColumns,
    readonly record: CsvRecord,
  ) {
    this.line = record.line;
  }

  cell(column: SettleUpColumn): string {
    const col = this.columns[column];
    return col === undefined ? '' : (this.record.cells[col - 1] ?? '');
  }

  optional(column: SettleUpColumn): string | null {
    const text = this.cell(column).trim();
    return text === '' ? null : text;
  }

  /** A row error at the column of `column`. */
  fail(code: RowIssueCode, message: string, column: SettleUpColumn | null): never {
    rowError(code, message, this.line, column === null ? null : (this.columns[column] ?? null));
  }

  names(column: 'whoPaid' | 'forWhom'): string[] {
    const names = listOf(this.cell(column));
    if (names.length === 0) {
      this.fail('LIST_INVALID', 'A row has no name in Who paid or For whom', column);
    }
    if (names.some((n) => n === '')) {
      this.fail('LIST_INVALID', 'A list of names has an empty item', column);
    }
    if (new Set(names.map((n) => n.normalize('NFC'))).size !== names.length) {
      this.fail('LIST_INVALID', 'A name appears twice in one list', column);
    }
    return names;
  }

  amounts(column: 'amount' | 'splitAmounts', exponent: number): number[] {
    const col = this.columns[column];
    if (col === undefined) return [];
    return listOf(this.cell(column)).map((item) => readAmount(item, exponent, this.line, col));
  }
}

/** 1 or -1 for the sign of the non-zero values (0 when none), NaN when they mix signs. */
function signOf(values: readonly number[]): number {
  const signs = new Set(values.filter((v) => v !== 0).map(Math.sign));
  return signs.size > 1 ? Number.NaN : ([...signs][0] ?? 0);
}

/** The payer and split amounts, checked against the names and each other. */
function rowAmounts(r: RowReader, payers: number, participants: number, exponent: number) {
  const paid = r.amounts('amount', exponent);
  if (paid.length !== payers) {
    r.fail('LIST_INVALID', 'The amounts do not match the payers one to one', 'amount');
  }
  const split = r.amounts('splitAmounts', exponent);
  if (split.length !== 0 && split.length !== participants) {
    const message = 'The split amounts do not match the people in For whom one to one';
    r.fail('LIST_INVALID', message, 'splitAmounts');
  }
  const paidSign = signOf(paid);
  const splitSign = signOf(split);
  if (Number.isNaN(paidSign) || Number.isNaN(splitSign) || paidSign * splitSign < 0) {
    r.fail('AMOUNT_SIGNS_MIXED', 'A row mixes positive and negative amounts', null);
  }
  if (paidSign !== 0 && split.length !== 0 && splitSign === 0) {
    r.fail('SPLIT_INVALID', 'All split amounts are 0 but the amount is not', 'splitAmounts');
  }
  return { paid, splitAmounts: split.length === 0 ? null : split };
}

const ROW_TYPES = ['expense', 'transfer', 'income'] as const;

function readRow(r: RowReader, members: Members): SettleUpRow {
  const date = settleUpDate(r.cell('dateTime'));
  if (date === null) r.fail('DATE_INVALID', 'The date is not a valid date and time', 'dateTime');
  const typeText = r.cell('type').trim().toLowerCase() || 'expense';
  const type = ROW_TYPES.find((t) => t === typeText);
  if (type === undefined) {
    r.fail('TYPE_UNKNOWN', 'The type is not expense, transfer, or income', 'type');
  }
  const currency = r.cell('currency').trim();
  if (!isCurrencyCode(currency)) {
    r.fail('CURRENCY_UNKNOWN', 'The currency is not a known ISO 4217 code', 'currency');
  }
  const payerNames = r.names('whoPaid');
  const participantNames = r.names('forWhom');
  const amounts = rowAmounts(
    r,
    payerNames.length,
    participantNames.length,
    currencyExponent(currency),
  );
  return {
    line: r.line,
    date,
    type,
    purpose: r.cell('purpose'),
    category: r.cell('category'),
    currency,
    payers: payerNames.map((n) => members.indexOf(n, r.columns.whoPaid)),
    participants: participantNames.map((n) => members.indexOf(n, r.columns.forWhom)),
    ...amounts,
    exchangeRate: r.optional('exchangeRate'),
    convertedAmount: r.optional('convertedAmount'),
    hasReceipt: r.optional('receipt') !== null,
  };
}

/**
 * Reads a Settle Up "Export to CSV" file (F13, 04 Algorithms section 11): a header, then one row
 * per transaction; several payers or participants are separated by `;`, with amounts in the same
 * order. The CSV layer, limits and never-evaluate rule are the Splitwise reader's. The header must
 * name Who paid, Amount, Currency, For whom and Date & time; unknown columns are listed. A problem
 * in a row leaves it out as a row error. At most `MAX_MEMBERS_PER_GROUP` names. Never throws.
 */
export function parseSettleUpCsv(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): { readonly ok: true; readonly file: SettleUpFile } | FileFailure {
  const csv = readCsvFile(input, limits);
  if (!csv.ok) return csv;
  const { header } = csv;
  const read = readHeader(header.cells);
  if (read === null) {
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
  const lastRequired = Math.max(...REQUIRED_COLUMNS.map((c) => columns[c]));
  const failure = readRows(csv.body, rowErrors, (record) => {
    const width = record.cells.length;
    if (width > header.cells.length || width < lastRequired) {
      const message = 'The row has a different number of columns than the header';
      rowError('COLUMN_COUNT', message, record.line, null);
    }
    rows.push(readRow(new RowReader(columns, record), members));
    if (members.list.length <= MAX_MEMBERS_PER_GROUP) return null;
    return issue('TOO_MANY_MEMBERS', 'The file has more people than a group can have', record.line);
  });
  return (
    failure ?? {
      ok: true,
      file: { members: members.list, rows, rowErrors, columns, ignoredColumns: ignored },
    }
  );
}
