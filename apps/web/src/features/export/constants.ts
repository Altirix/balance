/** Constants of the export and import features (F13). Nothing in this folder inlines these. */

/** Byte order mark. Excel needs it to read a CSV file as UTF-8. */
export const CSV_BOM = '﻿';

/** RFC 4180 line end. */
export const CSV_EOL = '\r\n';

/** Separator of CSV cells. */
export const CSV_SEPARATOR = ',';

/** The quote character of CSV cells. A quote inside a cell is doubled. */
export const CSV_QUOTE = '"';

/**
 * First characters that make a spreadsheet read a text cell as a formula (CSV injection, docs/02
 * section 8): `=`, `+`, `-`, `@`, tab, and carriage return. A text cell that starts with one of
 * them gets `CSV_GUARD_PREFIX` in front. The full-width forms (U+FF1D, U+FF0B, U+FF0D, U+FF20)
 * are guarded as defence in depth (security review T11). Amount cells are exempt: the builder
 * formats them.
 */
export const CSV_FORMULA_STARTS: readonly string[] = [
  '=',
  '+',
  '-',
  '@',
  '\t',
  '\r',
  '\uFF1D',
  '\uFF0B',
  '\uFF0D',
  '\uFF20',
];

/** Put in front of a text cell that starts with a formula character. */
export const CSV_GUARD_PREFIX = "'";

/** Shape of an amount cell that the builder formats from minor units: `-12.50`, `1000`. */
export const CSV_NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/;

/** MIME type of a CSV download. */
export const CSV_MIME = 'text/csv;charset=utf-8';

/** MIME type of a JSON download. */
export const JSON_MIME = 'application/json;charset=utf-8';

/** Spaces of indent in the JSON file. Two keeps the file readable and small. */
export const JSON_INDENT = 2;

/** Longest name part of a download file name, in characters. */
export const FILE_NAME_MAX_LENGTH = 60;

/** File name part when the group name has no letter or digit that a file name can hold. */
export const FILE_NAME_FALLBACK = 'balance';

/** Milliseconds before the object URL of a download is revoked, so the browser can start it. */
export const REVOKE_DELAY_MS = 1_000;

/** Joins the names of several payers in one CSV cell. */
export const PAYER_SEPARATOR = '; ';

/** Routes of the export screens. */
export const EXPORT_PATH = '/more/export';
export const PRINT_PATH = '/more/export/print';
export const IMPORT_PATH = '/import';

/** Names of the query values of the print route. */
export const PRINT_QUERY = { from: 'from', to: 'to' } as const;

/** Most rounds that the import waits for the sync engine before it reports a stall. */
export const IMPORT_MAX_ROUNDS = 600;

/** Wait between two rounds when another engine holds the sync lock, in milliseconds. */
export const IMPORT_BUSY_WAIT_MS = 500;

/** Interval at which the import screen reads the number of waiting events, in milliseconds. */
export const IMPORT_PROGRESS_MS = 400;

/** Hex digits of a mapped ID after the prefix that is kept: 3 after the variant, then 12. */
export const MAPPED_ID_TAIL_HEX_DIGITS = 15;

/** Length of the part of an ID that a mapped ID keeps: 48-bit time, version, and variant. */
export const MAPPED_ID_KEPT_LENGTH = 20;

/**
 * Bits of the hashed start of each tail. The tail has 60 bits, so 50 bits of hash leave 10 bits
 * of room for the ranks of the IDs that share one prefix.
 */
export const MAPPED_ID_BASE_BITS = 50;

/** Prefix of the text that is hashed to map an ID, so no other hash use shares the input. */
export const ID_MAP_DOMAIN = 'balance-import-v1';
