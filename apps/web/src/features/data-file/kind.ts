/*
 * What kind of data file a member picked or dropped, told from its first bytes, so one button (or
 * a drop anywhere in a group) opens the right screen: a Balance backup restores, a CSV export of
 * another app imports. The screens check the file in full; this only picks the screen.
 */

/** The first bytes of a zip file (a local file header). */
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

/** Bytes read to tell the kinds apart: the zip header, or a BOM and leading spaces before `{`. */
const HEAD_BYTES = 64;

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const OPEN_BRACE = 0x7b;
/** Space, tab, line feed, carriage return. */
const SPACES = new Set([0x20, 0x09, 0x0a, 0x0d]);

/** A Balance backup (ZIP or JSON), or a CSV export of Splitwise or Settle Up. */
export type DataFileKind = 'backup' | 'csv';

/** True when the first bytes are those of a zip file. */
export function looksLikeZip(head: Uint8Array): boolean {
  return ZIP_MAGIC.every((byte, i) => head[i] === byte);
}

/** True when the text starts with `{` after an optional UTF-8 BOM and spaces: a JSON object. */
function looksLikeJson(head: Uint8Array): boolean {
  let i = UTF8_BOM.every((byte, n) => head[n] === byte) ? UTF8_BOM.length : 0;
  while (i < head.length && SPACES.has(head[i] ?? -1)) i += 1;
  return head[i] === OPEN_BRACE;
}

/** The kind of a data file. A zip or a JSON object is a backup; anything else goes to the import. */
export async function dataFileKind(file: Blob): Promise<DataFileKind> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  return looksLikeZip(head) || looksLikeJson(head) ? 'backup' : 'csv';
}

/** What the file pickers of Group data offer: both kinds. */
export const DATA_FILE_ACCEPT = '.zip,.json,.csv,application/zip,application/json,text/csv';
