import { useEffect, useState } from 'react';

/**
 * A `blob:` URL of a blob while the component shows it. A new blob gets a new URL; the old one is
 * revoked at once, and the last one when the component unmounts. Null for no blob, or where the
 * browser (or the test DOM) has no object URLs.
 */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === null || blob === undefined || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(made);
    };
  }, [blob]);
  return url;
}
