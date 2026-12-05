import {
  CSV_BOM,
  CSV_EOL,
  CSV_FORMULA_STARTS,
  CSV_GUARD_PREFIX,
  CSV_NUMBER_PATTERN,
  CSV_QUOTE,
  CSV_SEPARATOR,
} from './constants';

/**
 * A cell is text or a number. Text is guarded against formula injection. A number is a plain
 * decimal that the builder made from minor units; it is never guarded, so a refund stays `-12.50`.
 */
export type CsvCell = string | CsvNumber;

/** A decimal amount cell. Make it with `csvNumber`. */
export interface CsvNumber {
  readonly decimal: string;
}

/** Wraps a plain decimal such as `-12.50`. Throws for anything else, so text never skips the guard. */
export function csvNumber(decimal: string): CsvNumber {
  if (!CSV_NUMBER_PATTERN.test(decimal)) throw new Error('Not a plain decimal');
  return { decimal };
}

/** Puts an apostrophe in front of a text cell that starts with a formula character. */
export function guardText(text: string): string {
  const first = text.charAt(0);
  return CSV_FORMULA_STARTS.includes(first) ? `${CSV_GUARD_PREFIX}${text}` : text;
}

/** True when RFC 4180 needs quotes around this text. */
function needsQuotes(text: string): boolean {
  return (
    text.includes(CSV_SEPARATOR) ||
    text.includes(CSV_QUOTE) ||
    text.includes('\r') ||
    text.includes('\n')
  );
}

/** One cell as it appears in the file. */
export function csvField(cell: CsvCell): string {
  if (typeof cell !== 'string') return cell.decimal;
  const text = guardText(cell);
  return needsQuotes(text)
    ? `${CSV_QUOTE}${text.replaceAll(CSV_QUOTE, CSV_QUOTE + CSV_QUOTE)}${CSV_QUOTE}`
    : text;
}

/** One row without the line end. */
export function csvRow(cells: readonly CsvCell[]): string {
  return cells.map(csvField).join(CSV_SEPARATOR);
}

/**
 * A whole CSV document: byte order mark, rows joined by CRLF, and a CRLF after the last row.
 * RFC 4180 with UTF-8 (F13-A1).
 */
export function buildCsv(rows: readonly (readonly CsvCell[])[]): string {
  return CSV_BOM + rows.map((row) => csvRow(row) + CSV_EOL).join('');
}
