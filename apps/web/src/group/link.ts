import { PUBLIC_ORIGIN } from '../config';

/** `<origin>/g#t=<token>&g=<group id>`: no server log or Referer sees the fragment (D01). */
export function buildGroupLink(
  groupId: string,
  token: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  const fragment = new URLSearchParams({ t: token, g: groupId }).toString();
  return `${origin}/g#${fragment}`;
}

/** 128 random bits (D01) as 22 base64url characters. The server stores only its hash. */
export function newGroupToken(): string {
  let binary = '';
  for (const b of crypto.getRandomValues(new Uint8Array(16))) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export type ShareResult = 'shared' | 'cancelled' | 'copied' | 'failed';

/** The share sheet when the browser has one, else the clipboard. */
export async function shareGroupLink(
  groupId: string,
  token: string,
  groupName: string,
  message: string,
): Promise<ShareResult> {
  const url = buildGroupLink(groupId, token);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: groupName, text: message, url });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // The share sheet failed: copy instead.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
