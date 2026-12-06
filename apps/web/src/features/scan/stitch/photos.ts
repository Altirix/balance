import type { OcrPage, ReceiptLayoutPage } from '@balance/core';
import type { ScanFailure } from '../failure';

/*
 * The photos of one receipt that the member stitches (F14). They live in memory of the scan
 * screen only: never in storage, never sent anywhere on this path. What a read leaves is text.
 */

/** What reading one photo left: its text lines, or why it failed. The picture is not kept in it. */
export type PhotoRead =
  | {
      kind: 'ok';
      ocr: OcrPage;
      layout: ReceiptLayoutPage;
      /** True for a PDF page read from its own text: its lines are exact (13.6). */
      exact?: boolean;
    }
  | { kind: 'bad'; failure: ScanFailure };

/** One photo in the list, in the order the member sees it. */
export interface ScanPhoto {
  /** Stable key of the list and of its small picture. A retake gives a new one. */
  id: string;
  file: File;
  /** Null until the photo is read. */
  read: PhotoRead | null;
}

/** The list and the counter of the next key. */
export interface PhotoList {
  photos: readonly ScanPhoto[];
  nextId: number;
}

export const emptyPhotoList: PhotoList = { photos: [], nextId: 1 };

/** A list of these files, not read. Files over the cap are left out; `dropped` counts them. */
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

/** The list without one photo. */
export function removePhoto(list: PhotoList, id: string): PhotoList {
  return { ...list, photos: list.photos.filter((p) => p.id !== id) };
}

/** One photo replaced by a new file in the same place. The new photo is not read. */
export function retakePhoto(list: PhotoList, id: string, file: File): PhotoList {
  return {
    photos: list.photos.map((p) => (p.id === id ? { id: `p${list.nextId}`, file, read: null } : p)),
    nextId: list.nextId + 1,
  };
}

/** Keeps what a read left on the photo with this ID. A photo that is gone is ignored. */
export function withRead(list: PhotoList, id: string, read: PhotoRead): PhotoList {
  return { ...list, photos: list.photos.map((p) => (p.id === id ? { ...p, read } : p)) };
}

/** Photos that no read has seen. */
export function unreadPhotos(list: PhotoList): ScanPhoto[] {
  return list.photos.filter((p) => p.read === null);
}
