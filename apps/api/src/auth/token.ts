import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isGroupTokenFormat as isCanonicalGroupToken } from '@balance/schema';
import { AUTH_SCHEME, GROUP_TOKEN_BYTES } from '../constants';

/**
 * Makes a group token: 128 random bits from the OS CSPRNG, base64url without padding (D01).
 * Clients make their own token at group create; the server uses this only in tests and tools.
 */
export function newGroupToken(): string {
  return randomBytes(GROUP_TOKEN_BYTES).toString('base64url');
}

/**
 * Hash stored in `groups.token_hash` (D01, 02 Architecture section 11.1): SHA-256 of the UTF-8 token.
 * The token has 128 random bits, so a fast unkeyed hash cannot be reversed or brute forced, and a
 * deterministic hash allows a direct unique-index lookup. A keyed hash (HMAC with a server pepper)
 * adds key management and rotation risk for no real gain at this entropy, so it is not used.
 * This is the only token hash implementation. The raw token is never stored or logged.
 */
export function hashGroupToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}

/**
 * True when the value is a canonical encoded group token: right length, base64url, no padding,
 * zero unused bits. The one definition is `GroupToken` in packages/schema.
 */
export function isGroupTokenFormat(value: string): boolean {
  return isCanonicalGroupToken(value);
}

/**
 * Reads the token from an `Authorization: Bearer <token>` header value. Returns null when the
 * header is absent, uses another scheme, or the token is not in group token format. Never throws.
 */
export function readBearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const space = header.indexOf(' ');
  if (space < 0) return null;
  if (header.slice(0, space).toLowerCase() !== AUTH_SCHEME.toLowerCase()) return null;
  const token = header.slice(space + 1).trim();
  return isGroupTokenFormat(token) ? token : null;
}

/**
 * SHA-256 of a secret header that holds a 128-bit value in group token format (`X-Pin-Grant`,
 * `X-Account-Session`), or null when the header is missing or malformed. Never throws.
 */
export function hashHeaderSecret(header: string | undefined): Uint8Array | null {
  const value = header?.trim();
  return value !== undefined && isGroupTokenFormat(value) ? hashGroupToken(value) : null;
}

/** Compares two token hashes in constant time. False when the lengths differ. */
export function tokenHashesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
