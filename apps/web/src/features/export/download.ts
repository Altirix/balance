import { REVOKE_DELAY_MS } from './constants';

/**
 * Hands a text file to the browser: a Blob, an object URL, and a link with `download` that is
 * clicked once. The object URL is revoked after a short delay, so the file is not kept in
 * memory. Nothing is sent over the network.
 */
export function downloadText(text: string, fileName: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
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
