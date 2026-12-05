/**
 * Problems that the Splitwise and Settle Up importers report (F13). The importer never throws on bad input:
 * each problem is a value with a fixed message. A message never contains text from the file, so
 * the wizard can show it as is.
 */

/** Problems that stop the whole file (CSV layer and header). */
export type FileIssueCode =
  | 'FILE_TOO_LARGE'
  | 'FILE_NOT_UTF8'
  | 'FILE_EMPTY'
  | 'TOO_MANY_ROWS'
  | 'TOO_MANY_COLUMNS'
  | 'CELL_TOO_LONG'
  | 'UNTERMINATED_QUOTE'
  | 'TEXT_AFTER_QUOTE'
  | 'STRAY_QUOTE'
  | 'BARE_CR'
  | 'HEADER_INVALID'
  | 'MEMBER_NAME_EMPTY'
  | 'TOO_MANY_ROW_ERRORS'
  | 'TOO_MANY_MEMBERS';

/** Problems with one data row. The row is left out of the parsed file. */
export type RowIssueCode =
  | 'COLUMN_COUNT'
  | 'DATE_INVALID'
  | 'CURRENCY_UNKNOWN'
  | 'AMOUNT_INVALID'
  | 'AMOUNT_TOO_PRECISE'
  | 'AMOUNT_TOO_LARGE'
  | 'NETS_NOT_ZERO_SUM'
  | 'DUPLICATE_TOTAL'
  | 'TYPE_UNKNOWN'
  | 'LIST_INVALID'
  | 'AMOUNT_SIGNS_MIXED'
  | 'SPLIT_INVALID';

/** Problems that stop an import plan: the plan has no events until they are fixed. */
export type BlockerCode =
  | 'ROW_ERROR'
  | 'MAPPING_INVALID'
  | 'MEMBER_UNKNOWN'
  | 'MEMBER_MAPPED_TWICE'
  | 'MEMBER_NAME_INVALID'
  | 'SKIPPED_MEMBER_HAS_AMOUNTS'
  | 'RATE_MISSING'
  | 'RATE_INVALID'
  | 'RATE_TOO_SMALL'
  | 'BALANCE_MISMATCH'
  | 'TOTAL_MISMATCH'
  | 'NOTHING_TO_IMPORT'
  | 'EVENT_INVALID'
  | 'OPTIONS_INVALID';

/** Facts the wizard shows before Confirm. The import can go ahead. */
export type WarningCode =
  | 'TOTAL_MISSING'
  | 'AMOUNT_ADJUSTED'
  | 'PAYMENT_AS_EXPENSE'
  | 'PAYMENT_AMOUNT_DIFFERS'
  | 'PAYMENT_TOO_SMALL'
  | 'TITLE_SHORTENED'
  | 'TITLE_REPLACED'
  | 'NAME_SHORTENED'
  | 'DUPLICATE_NAME'
  | 'LOOKALIKE_NAME'
  | 'MEMBER_ARCHIVED'
  | 'COLUMN_IGNORED'
  | 'SPLIT_ADJUSTED'
  | 'RECEIPTS_NOT_IMPORTED'
  | 'FILE_RATE_INVALID'
  | 'FILE_RATES_IGNORED'
  | 'RATE_CONVERTED_DIFFERS'
  | 'RATES_VARY_BY_ROW';

/** Reasons a parsed row creates no event. */
export type SkipReason = 'ZERO_NET' | 'ZERO_COST';

/** Every issue code. */
export type ImportIssueCode = FileIssueCode | RowIssueCode | BlockerCode | WarningCode;

/** One problem. `line` is the 1-based line where the CSV record starts; `column` is 1-based. */
export interface ImportIssue<C extends ImportIssueCode = ImportIssueCode> {
  readonly code: C;
  readonly line: number | null;
  readonly column: number | null;
  readonly message: string;
}

/** Builds an issue. */
export function issue<C extends ImportIssueCode>(
  code: C,
  message: string,
  line: number | null = null,
  column: number | null = null,
): ImportIssue<C> {
  return { code, line, column, message };
}
