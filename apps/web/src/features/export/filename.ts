import { FILE_NAME_FALLBACK, FILE_NAME_MAX_LENGTH } from './constants';

/**
 * Safe file name part from a group name: lower-case letters and digits, joined by single dashes.
 * Accents go through NFKD, so "Café" gives "cafe". No path part, dot, or control character stays.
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
  return slug === '' ? FILE_NAME_FALLBACK : slug;
}

/** File name of a download: `<group>-<kind>-<date>.<extension>`. */
export function exportFileName(
  groupName: string,
  kind: string,
  date: string,
  extension: 'csv' | 'json',
): string {
  return `${fileNamePart(groupName)}-${kind}-${date}.${extension}`;
}
