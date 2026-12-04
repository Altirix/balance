import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AUTH_SCHEME, GROUP_TOKEN_BYTES, GROUP_TOKEN_LENGTH } from '../constants';

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Makes a new group token: 128 random bits from the OS CSPRNG, base64url without padding (D01). */
export function newGroupToken(): string {
  return randomBytes(GROUP_TOKEN_BYTES).toString('base64url');
}

/**
 * Hash stored in `groups.token_hash` (D01, 02 Architecture section 4): SHA-256 of the UTF-8 token.
 * The token has 128 random bits, so a fast unkeyed hash cannot be reversed or brute forced, and a
 * deterministic hash allows a direct unique-index lookup. A keyed hash (HMAC with a server pepper)
 * adds key management and rotation risk for no real gain at this entropy, so it is not used.
 * This is the only token hash implementation. The raw token is never stored or logged.
 */
export function hashGroupToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}

/** True when the value is a canonical encoded group token: right length, base64url, no padding. */
export function isGroupTokenFormat(value: string): boolean {
  return (
    value.length === GROUP_TOKEN_LENGTH &&
    BASE64URL.test(value) &&
    Buffer.from(value, 'base64url').toString('base64url') === value
  );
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

/** Compares two token hashes in constant time. False when the lengths differ. */
export function tokenHashesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
