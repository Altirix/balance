import { PUBLIC_ORIGIN } from '../config';

/**
 * Build the group link: `<origin>/g#t=<token>&g=<group id>`.
 * Both values sit in the fragment, so no server log or Referer header sees them (D01).
 * The architecture doc gives `#t=<token>`; the group ID is added so the app can find the group.
 */
export function buildGroupLink(
  groupId: string,
  token: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  const fragment = new URLSearchParams({ t: token, g: groupId }).toString();
  return `${origin}/g#${fragment}`;
}

/** Bytes of entropy in a group token (D01: 128 bits). */
const TOKEN_BYTES = 16;

/** Encode bytes as base64url without padding. */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/**
 * Make a new group token on this device: 16 random bytes, base64url, 22 characters.
 * The server stores only its hash. The token is never logged.
 */
export function newGroupToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

export type ShareResult = 'shared' | 'cancelled' | 'copied' | 'failed';

/**
 * Share the group link with the share sheet when the browser has one, else copy it. The one
 * place that shares a group link outside the create-group share step, which has its own buttons.
 */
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
      // The share sheet failed: fall through to copy.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
