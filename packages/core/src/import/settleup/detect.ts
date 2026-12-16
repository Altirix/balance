import { CSV_LIMITS, type CsvLimits } from '../csv';
import { SPLITWISE_FIXED_COLUMNS } from '../splitwise';
import { firstRecord, readSettleUpHeader } from './parse';

/** Source of an import file, from its header row. */
export type ImportSource = 'splitwise' | 'settleup' | 'unknown';

/**
 * Tells the wizard which reader to use (04 Algorithms section 11.9). Reads only the first
 * non-blank CSV record. `splitwise` when it starts with Date, Description, Category, Cost,
 * Currency and has at least one member column; `settleup` when it has the Settle Up columns
 * Who paid, Amount, Currency, For whom, and Date & time; `unknown` otherwise, also when the CSV
 * layer stops (the reader then gives the exact problem). Never throws.
 */
export function detectImportSource(
  input: string | Uint8Array,
  limits: CsvLimits = CSV_LIMITS,
): ImportSource {
  const header = firstRecord(input, limits);
  if (header === null) return 'unknown';
  const cells = header.cells;
  const splitwise =
    cells.length > SPLITWISE_FIXED_COLUMNS.length &&
    SPLITWISE_FIXED_COLUMNS.every(
      (name, i) => (cells[i] ?? '').trim().toLowerCase() === name.toLowerCase(),
    );
  if (splitwise) return 'splitwise';
  return readSettleUpHeader(cells).ok ? 'settleup' : 'unknown';
}
