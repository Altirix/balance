import type { OcrPage, ReceiptLayoutPage } from '@balance/receipt-reader';
import type { ScanFailure } from '../failure';

// The photos of one receipt, in memory of the scan screen only. What a read leaves is text.

/** The picture is not kept in it. */
export type PhotoRead =
  { kind: 'ok'; ocr: OcrPage; layout: ReceiptLayoutPage } | { kind: 'bad'; failure: ScanFailure };

export interface ScanPhoto {
  /** A retake gives a new one. */
  id: string;
  file: File;
  read: PhotoRead | null;
}

export interface PhotoList {
  photos: readonly ScanPhoto[];
  nextId: number;
}

export const emptyPhotoList: PhotoList = { photos: [], nextId: 1 };

/** Files over the cap are left out; `dropped` counts them. */
export function addPhotos(
  list: PhotoList,
  files: readonly File[],
  max: number,
): { list: PhotoList; dropped: number } {
  const room = Math.max(0, max - list.photos.length);
  const taken = files.slice(0, room);
  const added = taken.map((file, i): ScanPhoto => ({
    id: `p${list.nextId + i}`,
    file,
    read: null,
  }));
  return {
    list: { photos: [...list.photos, ...added], nextId: list.nextId + added.length },
    dropped: files.length - taken.length,
  };
}

export function removePhoto(list: PhotoList, id: string): PhotoList {
  return { ...list, photos: list.photos.filter((p) => p.id !== id) };
}

export function retakePhoto(list: PhotoList, id: string, file: File): PhotoList {
  return {
    photos: list.photos.map((p) => (p.id === id ? { id: `p${list.nextId}`, file, read: null } : p)),
    nextId: list.nextId + 1,
  };
}

export function withRead(list: PhotoList, id: string, read: PhotoRead): PhotoList {
  return { ...list, photos: list.photos.map((p) => (p.id === id ? { ...p, read } : p)) };
}
