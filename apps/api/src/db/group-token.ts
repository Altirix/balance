import { createHash, randomBytes } from 'node:crypto';

/** Bytes of entropy in a group token (D01: 128 bits). */
export const GROUP_TOKEN_BYTES = 16;

/** Makes a new group token: 128 random bits from the OS CSPRNG, base64url without padding. */
export function newGroupToken(): string {
  return randomBytes(GROUP_TOKEN_BYTES).toString('base64url');
}

/**
 * Hash stored in `groups.token_hash` (D01, 02 Architecture section 4): SHA-256 of the UTF-8 token.
 * The token has 128 random bits, so a fast unkeyed hash cannot be reversed or brute forced, and a
 * deterministic hash allows a direct unique-index lookup. A keyed hash (HMAC with a server pepper)
 * adds key management and rotation risk for no real gain at this entropy, so it is not used.
 * The raw token is never stored or logged.
 */
export function hashGroupToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}
