/** Bytes of entropy in a group token (D01: 128 bits). */
export const TOKEN_BYTES = 16;

/** Encode bytes as base64url without padding. */
export function toBase64Url(bytes: Uint8Array): string {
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
