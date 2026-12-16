import { useEffect, useState } from 'react';
import { isReaderCached, readerBytes, supportsSimd } from './assets';
import { OCR_BYTES_PER_MB } from './constants';

/** Is the reader on this device? `checking` until the cache has answered. */
export type ReaderState = 'checking' | 'ready' | 'missing';

/** The first download in whole megabytes, for the words "about N MB". */
export function readerDownloadMb(): number {
  return Math.round(readerBytes(supportsSimd() ? 'coreSimd' : 'corePlain') / OCR_BYTES_PER_MB);
}

/** Reads Cache Storage once when the screen opens. */
export function useReaderState(): ReaderState {
  const [state, setState] = useState<ReaderState>('checking');
  useEffect(() => {
    let live = true;
    void isReaderCached().then((cached) => {
      if (live) setState(cached ? 'ready' : 'missing');
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}
