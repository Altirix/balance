import { useEffect, useState } from 'react';
import { OCR_BYTES_PER_MB } from './constants';
import { deviceReader } from './device';

/** Is the reader on this device? `checking` until the cache has answered. */
export type ReaderState = 'checking' | 'ready' | 'missing';

/**
 * The first download of the reader of this device in whole megabytes, for the words "about N
 * MB": the real bytes of its files (PaddleOCR about 21 MB, Tesseract about 7 MB).
 */
export function readerDownloadMb(): number {
  return Math.round(deviceReader.bytes() / OCR_BYTES_PER_MB);
}

/** Reads Cache Storage once when the screen opens. */
export function useReaderState(): ReaderState {
  const [state, setState] = useState<ReaderState>('checking');
  useEffect(() => {
    let live = true;
    void deviceReader.isCached().then((cached) => {
      if (live) setState(cached ? 'ready' : 'missing');
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}
