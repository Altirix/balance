import { useEffect, useState } from 'react';
import { OCR_BYTES_PER_MB } from './constants';
import { deviceReader } from './device';

/**
 * Is the reader on this device? `checking` until the cache has answered. `unsupported` when the
 * reader cannot run on this device.
 */
export type ReaderState = 'checking' | 'ready' | 'missing' | 'unsupported';

/**
 * The first download of the reader of this device in whole megabytes, for the words "about N
 * MB": the real bytes of its files (PaddleOCR about 21 MB). Known once the state has answered.
 */
export function readerDownloadMb(): number {
  return Math.round(deviceReader.bytes() / OCR_BYTES_PER_MB);
}

/** Loads the reader and reads Cache Storage once when the screen opens. */
export function useReaderState(): ReaderState {
  const [state, setState] = useState<ReaderState>('checking');
  useEffect(() => {
    let live = true;
    void (async () => {
      let next: ReaderState;
      try {
        if ((await deviceReader.engine()) === null) next = 'unsupported';
        else next = (await deviceReader.isCached()) ? 'ready' : 'missing';
      } catch {
        next = 'missing';
      }
      if (live) setState(next);
    })();
    return () => {
      live = false;
    };
  }, []);
  return state;
}
