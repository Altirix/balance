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

const isExtension = (value: string): value is Extension => Object.hasOwn(MIME_TYPES, value);

/** Safe file name part: lower-case letters and digits ("Café" gives "cafe"), else `balance`. */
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
 * Hands a file to the browser through a Blob, an object URL and a hidden link clicked once, typed
 * by the extension of `fileName`. The URL is revoked soon after. Nothing is sent over the network.
 */
export function downloadFile(part: BlobPart, fileName: string): void {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1);
  const type = isExtension(extension) ? MIME_TYPES[extension] : '';
  const url = URL.createObjectURL(new Blob([part], { type }));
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

/** The names other areas call it by: a text export, a bill PDF kept on this device. */
export { downloadFile as downloadText, downloadFile as downloadBlob };
