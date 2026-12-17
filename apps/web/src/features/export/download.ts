/** Longest name part of a download file name, in characters. */
const FILE_NAME_MAX_LENGTH = 60;

/** Milliseconds before the object URL of a download is revoked, so the browser can start it. */
export const REVOKE_DELAY_MS = 1_000;

const MIME_TYPES = {
  csv: 'text/csv;charset=utf-8',
  json: 'application/json;charset=utf-8',
  zip: 'application/zip',
  pdf: 'application/pdf',
} as const;

type Extension = keyof typeof MIME_TYPES;

/**
 * Safe file name part from a group name: lower-case letters and digits, joined by single dashes.
 * Accents go through NFKD, so "Café" gives "cafe". No path part, dot, or control character stays.
 * `balance` when nothing is left.
 */
export function fileNamePart(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, FILE_NAME_MAX_LENGTH)
    .replace(/-+$/g, '');
  return slug === '' ? 'balance' : slug;
}

/** File name of a download: `<group>-<kind>-<date>.<extension>`. */
export function exportFileName(
  groupName: string,
  kind: string,
  date: string,
  extension: Extension,
): string {
  return `${fileNamePart(groupName)}-${kind}-${date}.${extension}`;
}

/**
 * Hands a text file to the browser through a Blob, an object URL, and a hidden link that is
 * clicked once. The type comes from the extension of `fileName`. The URL is revoked after a short
 * delay, so the file is not kept in memory. Nothing is sent over the network.
 */
export function downloadText(text: string, fileName: string): void {
  downloadPart(text, fileName);
}

/** Hands a binary file (a backup zip) to the browser, the same way as `downloadText`. */
export function downloadBytes(bytes: Uint8Array, fileName: string): void {
  downloadPart(bytes as Uint8Array<ArrayBuffer>, fileName);
}

/** Hands a file kept on this device (a bill PDF) to the browser, the same way as `downloadText`. */
export function downloadBlob(blob: Blob, fileName: string): void {
  downloadPart(blob, fileName);
}

function downloadPart(part: BlobPart, fileName: string): void {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1) as Extension;
  const url = URL.createObjectURL(new Blob([part], { type: MIME_TYPES[extension] }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
